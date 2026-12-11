import { BadRequestException, Injectable, NotAcceptableException, UnprocessableEntityException } from "@nestjs/common";
import { InjectDataSource, InjectRepository } from "@nestjs/typeorm";
import { Campaign } from "./entities/campaign.entity";
import { DataSource, EntityManager, In, Repository } from "typeorm";
import { NotificationService } from "../notifications/notification.service";
import { Cron, CronExpression } from "@nestjs/schedule";
import { MinioService } from "src/minio/minio.service";
import { VideoOptimizerService } from "src/media/video-optimizer.service";
import { AdCreative } from "src/ad-creatives/entities/ad-creative.entity";
import { AdSet } from "src/ad-sets/entities/ad-sets.entity";
import { Ad } from "src/ads/entities/ad.entity";
import { AdvertiserService } from "src/advertisers/advertiser.service";
import { PointsService } from "src/points/points.service";
import { isAllowedFormat } from "src/ads/ad-formats";
import { assertBannerImage } from "src/ads/banner-size";
import { AdPackageService } from "src/ad-packages/ad-package.service";
import { applyPackage, assertStartNotPast, dateOnly } from "src/ad-packages/package-pricing";
import { CampaignObjectiveService, type ObjectiveInput } from "src/campaign-objectives/campaign-objective.service";
import { ActivityService } from "src/activity/activity.service";
import { AdminNotificationService } from "src/admin-notifications/admin-notification.service";

// What a budget edit can change; each is recorded in the history as before → after.
const BUDGET_FIELDS = ['name', 'packageName', 'packageQuantity', 'startDate', 'endDate', 'planCost', 'totalBudget'];

// Statuses an ad can only be in once it's fully paid.
const PAID_STATUSES = ['pending', 'active', 'paused'];

/** What sets a campaign's price and schedule: the package, how many units, and the start date. */
export interface PackageChoice {
    packageId?: string;
    packageQuantity?: number;
    startDate?: string;
}

export interface CreateFullCampaignInput {
    advertiserId: string;
    name: string;
    packageId: string;
    packageQuantity: number;
    startDate: string;
    /** Picked objectives only; empty when none. */
    objectives: ObjectiveInput[];
    assetType: string;
    destinationLink: string;
    ageMin: number;
    ageMax: number;
    gender: string;
    adType: string;
}

@Injectable()
export class CampaignService {
    constructor (
        @InjectRepository(Campaign)
        private campaignRepository: Repository<Campaign>,
        @InjectRepository(Ad)
        private adRepository: Repository<Ad>,
        private readonly notificationService: NotificationService,
        private readonly adminNotifications: AdminNotificationService,
        private readonly minioService: MinioService,
        private readonly advertiserService: AdvertiserService,
        private readonly pointsService: PointsService,
        private readonly packageService: AdPackageService,
        private readonly objectiveService: CampaignObjectiveService,
        private readonly activity: ActivityService,
        private readonly videos: VideoOptimizerService,
        @InjectDataSource()
        private readonly dataSource: DataSource,
    ) {}

    /** A new draft priced from an active package. */
    async createCampaign(data: { advertiserId: string; name: string; modelType?: string } & Required<PackageChoice>): Promise<Campaign> {
        const pkg = await this.packageService.findBuyable(data.packageId);
        try {
            const campaign = this.campaignRepository.create({
                advertiserId: data.advertiserId,
                name: data.name,
                ...(data.modelType ? { modelType: data.modelType } : {}),
                objectiveCost: 0,
                spentAmount: 0,
                // Always a draft; it leaves draft only through POST /campaigns/:id/pay.
                status: 'draft',
            });
            applyPackage(campaign, pkg, Number(data.packageQuantity), data.startDate);
            assertStartNotPast(data.startDate);
            return await this.activity.withHistory((manager) => manager.save(campaign), (saved) => ({
                action: 'campaign.created', entityType: 'campaign', entityId: saved.id, campaignId: saved.id, advertiserId: saved.advertiserId,
                summary: 'Created as a draft',
                meta: { package: `${saved.packageQuantity} × ${saved.packageName}`, totalBudget: Number(saved.totalBudget) },
            }));
        } catch (error) {
            if (error instanceof BadRequestException) throw error;
            throw new NotAcceptableException(error.message);
        }
    }

    async findCampaignList(advertiserIds?: string[]): Promise<Campaign[]> {
        try {
            if (advertiserIds && advertiserIds.length === 0) return [];
            return await this.campaignRepository.find({
                where: advertiserIds ? { advertiserId: In(advertiserIds) } : {},
                relations: { advertiser: true },
                select: { advertiser: { id: true, name: true } },
            });
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    async findCampaignById(id: string): Promise<Campaign> {
        try {
            const campaign = await this.campaignRepository.findOneBy({ id });
            if(!campaign) {
                throw new Error ("Campaign not found");
            }
            return campaign;
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    async updateCampaign(id: string, updateData: { name?: string } & PackageChoice): Promise<Campaign> {
        try {
            // Same row lock as payCampaign: a package save and a payment can't interleave,
            // so a paid campaign is never written back to draft or re-priced.
            return await this.dataSource.transaction(async (manager) => {
                const campaign = await manager.findOne(Campaign, { where: { id }, lock: { mode: 'pessimistic_write' } });
                if (!campaign) {
                    throw new BadRequestException('Campaign not found');
                }
                const before = { ...campaign };
                // Only the name and the package/schedule are editable here. Status, owner and payment
                // never change through this endpoint (status leaves draft only via payCampaign).
                if (updateData.name !== undefined) campaign.name = updateData.name;

                const { packageId, packageQuantity, startDate } = updateData;
                if (packageId !== undefined || packageQuantity !== undefined || startDate !== undefined) {
                    if (campaign.status !== 'draft') {
                        throw new BadRequestException('The package can only be changed while the ad is a draft');
                    }
                    // Only a new date is checked, so a draft whose start has passed can still change its package.
                    if (startDate !== undefined && startDate.slice(0, 10) !== dateOnly(campaign.startDate)) {
                        assertStartNotPast(startDate);
                    }
                    // Keeping the same package keeps the price the customer was shown, even if an admin changed it since.
                    const terms = packageId && packageId !== campaign.packageId
                        ? await this.packageService.findBuyable(packageId)
                        : { id: campaign.packageId, name: campaign.packageName, durationDays: campaign.packageDays, price: campaign.packagePrice };
                    applyPackage(
                        campaign,
                        terms,
                        Number(packageQuantity ?? campaign.packageQuantity),
                        startDate ?? dateOnly(campaign.startDate),
                    );
                }
                const saved = await manager.save(campaign);
                const changes = this.activity.diff(before, saved, BUDGET_FIELDS);
                if (Object.keys(changes).length) {
                    const onlyName = Object.keys(changes).every((f) => f === 'name');
                    await this.activity.record(manager, {
                        action: onlyName ? 'campaign.renamed' : 'campaign.budget_changed',
                        entityType: 'campaign', entityId: saved.id, campaignId: saved.id, advertiserId: saved.advertiserId,
                        summary: onlyName ? 'Renamed' : 'Budget changed', changes,
                    });
                }
                return saved;
            });
        } catch (error) {
            if (error instanceof BadRequestException) throw error;
            throw new NotAcceptableException(error.message);
        }
    }

    /** Pays a draft campaign with the payer's points and releases it: active for admins, pending review otherwise. */
    async payCampaign(id: string, role: string): Promise<Campaign> {
        const nextStatus = role === 'admin' ? 'active' : 'pending';
        const paid = await this.dataSource.transaction(async (manager) => {
            // Row lock so two quick "Pay" clicks can't both record a payment.
            const campaign = await manager.findOne(Campaign, { where: { id }, lock: { mode: 'pessimistic_write' } });
            if (!campaign) {
                throw new BadRequestException('Campaign not found');
            }
            if (campaign.status !== 'draft') {
                throw new BadRequestException('Only a draft ad can be paid');
            }
            if (!(Number(campaign.totalBudget) >= 1)) {
                throw new BadRequestException('This ad has no budget to pay for');
            }

            // The agency pays for its clients; an admin paying spends the customer's points, never their own.
            const payerId = await this.advertiserService.resolvePayerId(campaign.advertiserId);
            await this.pointsService.debit(manager, payerId, Number(campaign.totalBudget), 'spend', {
                referenceType: 'campaign',
                referenceId: campaign.id,
                note: campaign.name,
            });

            campaign.status = nextStatus;
            await manager.save(campaign);
            await manager
                .createQueryBuilder()
                .update(Ad)
                .set({ status: nextStatus })
                .where('status = :draft', { draft: 'draft' })
                .andWhere('ad_set_id IN (SELECT id FROM ad_sets WHERE campaign_id = :campaignId)', { campaignId: campaign.id })
                .execute();
            await this.activity.record(manager, {
                action: 'campaign.paid', entityType: 'campaign', entityId: campaign.id, campaignId: campaign.id, advertiserId: campaign.advertiserId,
                summary: nextStatus === 'active' ? 'Paid, and live without review' : 'Paid and sent for review',
                meta: { points: Number(campaign.totalBudget) },
            });
            return campaign;
        });

        await this.notificationService.createNotification({
            advertiserId: paid.advertiserId,
            title: "Notification about Payment",
            message: nextStatus === 'active'
                ? `Payment received. Your Ad is now active !`
                : `Payment received. Your Ad has been submitted for review !`,
        });
        if (nextStatus === 'pending') {
            await this.adminNotifications.adSentForReview(paid);
        }
        return paid;
    }

    /** What the Pay dialog shows: the amount and who pays it, with their current balance. */
    async getPaymentInfo(id: string): Promise<{ amount: number; payerId: string; payerName: string; balance: number }> {
        const campaign = await this.campaignRepository.findOneBy({ id });
        if (!campaign) {
            throw new BadRequestException('Campaign not found');
        }
        const payerId = await this.advertiserService.resolvePayerId(campaign.advertiserId);
        const payer = await this.pointsService.assertWalletOwner(payerId);
        return {
            amount: Number(campaign.totalBudget),
            payerId,
            payerName: payer.name,
            balance: payer.pointsBalance,
        };
    }

    @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
    async expireCampaigns() {
        try {
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const expiredCampaigns = await this.campaignRepository
                .createQueryBuilder('campaign')
                .where('campaign.status = :status', { status: 'active' })
                .andWhere('campaign.endDate < :today', { today })
                .getMany();

            for (const campaign of expiredCampaigns) {
                await this.dataSource.transaction(async (manager) => {
                    campaign.status = 'expired';
                    await manager.save(campaign);
                    await manager
                        .createQueryBuilder()
                        .update(Ad)
                        .set({ status: 'expired' })
                        .where('ad_set_id IN (SELECT id FROM ad_sets WHERE campaign_id = :campaignId)', { campaignId: campaign.id })
                        .execute();
                    await this.activity.record(manager, {
                        action: 'campaign.expired', entityType: 'campaign', entityId: campaign.id, campaignId: campaign.id, advertiserId: campaign.advertiserId,
                        summary: 'Ended: its run is over',
                    });
                });

                await this.notificationService.createNotification({
                    advertiserId: campaign.advertiserId,
                    title: "Notification about Campaign Status",
                    message: `Your Campaign has expired!`
                });
            }
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    /**
     * Changes a campaign's status together with its ads (they mirror the campaign) and any refund, in one
     * transaction: all of it is saved or none of it is. `expectedStatus` is checked under the row lock, so two
     * reviewers acting at once can't both approve or reject. The notification goes out only after the commit.
     */
    async changeCampaignStatus(id: string, status: string, expectedStatus?: string, reason?: string): Promise<Campaign> {
        // Advertisers are always told why their ad was rejected.
        const rejectReason = reason?.trim();
        if (status === 'rejected' && !rejectReason) {
            throw new BadRequestException('Give a reason for rejecting this ad');
        }
        let wasPending = false;
        try {
            const campaignData = await this.dataSource.transaction(async (manager) => {
                const campaign = await manager.findOne(Campaign, { where: { id }, lock: { mode: 'pessimistic_write' } });
                if (!campaign) {
                    throw new Error("Campaign not found");
                }
                if (expectedStatus && campaign.status !== expectedStatus) {
                    throw new BadRequestException(`Only ${expectedStatus} campaigns can be changed to ${status}`);
                }
                const previousStatus = campaign.status;
                wasPending = previousStatus === 'pending';
                const held = await this.pointsService.netSpentForCampaign(manager, campaign.id);

                // Reviewing, serving or paused ads must be paid in full (e.g. a refunded ad can't go live again).
                if (PAID_STATUSES.includes(status) && held < Number(campaign.totalBudget)) {
                    throw new BadRequestException('This ad has not been paid for');
                }

                campaign.status = status;
                const saved = await manager.save(campaign);

                // The campaign's ads move with it, through the same transaction's manager.
                await manager
                    .createQueryBuilder()
                    .update(Ad)
                    .set({ status })
                    .where('status = :previousStatus', { previousStatus })
                    .andWhere('ad_set_id IN (SELECT id FROM ad_sets WHERE campaign_id = :campaignId)', { campaignId: campaign.id })
                    .execute();

                // Points come back only when the ad never ran: rejected while under review, or sent back
                // to draft (where it must be paid again). A delivered ad that is rejected keeps its charge.
                const refunded = (status === 'rejected' && previousStatus === 'pending') || status === 'draft';
                if (refunded) {
                    await this.refundHeldPoints(manager, campaign, held, status === 'draft' ? `Ad returned to draft: ${campaign.name}` : `Ad rejected: ${campaign.name}`);
                }

                const approved = status === 'active' && previousStatus === 'pending';
                await this.activity.record(manager, {
                    action: approved ? 'campaign.approved' : status === 'rejected' ? 'campaign.rejected' : 'campaign.status_changed',
                    entityType: 'campaign', entityId: campaign.id, campaignId: campaign.id, advertiserId: campaign.advertiserId,
                    summary: approved ? 'Approved' : status === 'rejected' ? 'Rejected' : `Status changed from ${previousStatus} to ${status}`,
                    changes: { status: { from: previousStatus, to: status } },
                    meta: { ...(rejectReason ? { reason: rejectReason } : {}), ...(refunded && held > 0 ? { refundedPoints: held } : {}) },
                });
                return saved;
            });
            await this.notificationService.createNotification({
                advertiserId: campaignData?.advertiserId,
                title: "Notification about Campaign Status",
                message: status === 'rejected' && rejectReason
                    ? `Your Campaign has been rejected. Reason: ${rejectReason}`
                    : `Your Campaign has been ${status} !`
            })
            // Reviewed (or sent back): the "waiting for review" alert is done.
            if (wasPending && status !== 'pending') {
                await this.adminNotifications.resolve('ad_review', { campaignId: id });
            }
            return campaignData;
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    async deleteCampaign(id: string): Promise<Campaign> {
        try {
            return await this.dataSource.transaction(async (manager) => {
                const campaign = await manager.findOne(Campaign, { where: { id }, lock: { mode: 'pessimistic_write' } });
                if (!campaign) {
                    throw new Error("Campaign not found");
                }
                // A paid ad deleted before review never ran, so its points go back first.
                if (campaign.status === 'pending') {
                    const held = await this.pointsService.netSpentForCampaign(manager, campaign.id);
                    await this.refundHeldPoints(manager, campaign, held, `Ad deleted before review: ${campaign.name}`);
                }
                // The history keeps the campaign id, so the ad's history survives its deletion.
                await this.activity.record(manager, {
                    action: 'campaign.deleted', entityType: 'campaign', entityId: campaign.id, campaignId: campaign.id, advertiserId: campaign.advertiserId,
                    summary: `Deleted "${campaign.name}"`, meta: { status: campaign.status },
                });
                return await manager.remove(campaign);
            });
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    /** Returns the points a campaign still holds to its payer. No-op when nothing is held, so it never double-refunds. */
    private async refundHeldPoints(manager: EntityManager, campaign: Campaign, held: number, note: string): Promise<void> {
        if (held <= 0) return;
        const payerId = await this.advertiserService.resolvePayerId(campaign.advertiserId);
        await this.pointsService.credit(manager, payerId, held, 'refund', {
            referenceType: 'campaign',
            referenceId: campaign.id,
            note,
        });
    }

    async approveCampaign(id: string): Promise<Campaign> {
        try {
            // Campaign and ads become active together (serving needs both).
            return await this.changeCampaignStatus(id, 'active', 'pending');
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    async rejectCampaign(id: string, reason: string): Promise<Campaign> {
        try {
            // Campaign and ads are rejected and the points refunded together.
            return await this.changeCampaignStatus(id, 'rejected', 'pending', reason);
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    async createFullCampaign(input: CreateFullCampaignInput, file: Express.Multer.File) {
        // Before the upload: the ad type must take this kind of asset (e.g. reward video is video-only).
        if (!isAllowedFormat(input.adType, input.assetType)) {
            throw new BadRequestException(`${input.adType} ads can't use ${input.assetType}`);
        }
        if (input.adType === 'banner') {
            assertBannerImage(file);
        }
        // Validate and price the package before uploading, so a rejected ad leaves no orphan asset.
        const pkg = await this.packageService.findBuyable(input.packageId);
        const priced = this.campaignRepository.create({ objectiveCost: 0 });
        applyPackage(priced, pkg, input.packageQuantity, input.startDate);
        assertStartNotPast(input.startDate);
        const pricedObjectives = await this.objectiveService.priceObjectives(input.objectives, input.assetType);
        try {
            const assetPath = await this.minioService.upload(await this.videos.prepareUpload(file), `ad-creatives/${input.advertiserId}`);

            return await this.dataSource.transaction(async (manager) => {
                const creative = manager.create(AdCreative, {
                    advertiserId: input.advertiserId,
                    assetType: input.assetType,
                    asset: assetPath,
                    destinationLink: input.destinationLink,
                    status: 'active',
                });
                const savedCreative = await manager.save(creative);

                const campaign = manager.create(Campaign, {
                    advertiserId: input.advertiserId,
                    name: input.name,
                    packageId: priced.packageId,
                    packageName: priced.packageName,
                    packageDays: priced.packageDays,
                    packagePrice: priced.packagePrice,
                    packageQuantity: priced.packageQuantity,
                    startDate: priced.startDate,
                    endDate: priced.endDate,
                    planCost: priced.planCost,
                    objectiveCost: 0,
                    totalBudget: priced.totalBudget,
                    spentAmount: 0,
                    // Every new ad is a draft until it's paid (see payCampaign).
                    status: 'draft',
                    modelType: 'display_ads',
                });
                const savedCampaign = await manager.save(campaign);
                // Adds the objective rows and re-totals the campaign: package + objectives.
                await this.objectiveService.replaceForCampaign(manager, savedCampaign, pricedObjectives);

                const adSet = manager.create(AdSet, {
                    campaignId: savedCampaign.id,
                    ageMin: input.ageMin,
                    ageMax: input.ageMax,
                    gender: input.gender,
                });
                const savedAdSet = await manager.save(adSet);

                const ad = manager.create(Ad, {
                    adSetId: savedAdSet.id,
                    adCreativeId: savedCreative.id,
                    adType: input.adType,
                    status: 'draft',
                });
                const savedAd = await manager.save(ad);
                await this.activity.record(manager, {
                    action: 'ad.created', entityType: 'ad', entityId: savedAd.id, campaignId: savedCampaign.id, advertiserId: input.advertiserId,
                    summary: 'Created as a draft',
                    meta: { package: `${savedCampaign.packageQuantity} × ${savedCampaign.packageName}`, totalBudget: Number(savedCampaign.totalBudget) },
                });

                return { campaign: savedCampaign, adSet: savedAdSet, ad: savedAd, adCreative: savedCreative };
            });
        } catch (error) {
            // A video that couldn't be processed keeps its 422.
            if (error instanceof BadRequestException || error instanceof UnprocessableEntityException) throw error;
            throw new NotAcceptableException(error.message);
        }
    }
}