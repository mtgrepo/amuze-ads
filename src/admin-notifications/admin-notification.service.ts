import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Cron, CronExpression } from "@nestjs/schedule";
import { Repository } from "typeorm";
import { Campaign } from "src/campaigns/entities/campaign.entity";
import { Advertiser } from "src/advertisers/entities/advertiser.entity";
import { AdminNotification, type AdminNotificationType } from "./entities/admin-notification.entity";

/** Active campaigns ending within this many days get a "campaign ending" alert. Also used by the dashboard. */
export const ENDING_SOON_DAYS = 3;

export interface AdminNotificationInput {
    type: AdminNotificationType;
    title: string;
    message: string;
    advertiserId?: string | null;
    campaignId?: string | null;
    adId?: string | null;
    dedupeKey?: string | null;
}

function localDateString(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

@Injectable()
export class AdminNotificationService {
    private readonly logger = new Logger(AdminNotificationService.name);

    constructor(
        @InjectRepository(AdminNotification)
        private readonly repository: Repository<AdminNotification>,
        @InjectRepository(Campaign)
        private readonly campaignRepository: Repository<Campaign>,
        @InjectRepository(Advertiser)
        private readonly advertiserRepository: Repository<Advertiser>,
    ) {}

    /** A paid ad is waiting for review. */
    async adSentForReview(campaign: { id: string; name: string; advertiserId: string }): Promise<void> {
        const who = await this.describeAdvertiser(campaign.advertiserId);
        await this.notify({
            type: 'ad_review',
            title: `${campaign.name} is waiting for review`,
            message: `${who} paid for ${campaign.name} and sent it for review.`,
            advertiserId: campaign.advertiserId,
            campaignId: campaign.id,
        });
    }

    /** A paid extension is waiting for approval. */
    async extensionRequested(
        campaign: { id: string; name: string; advertiserId: string },
        extension: { days: number; newEndDate: string; amount: number },
    ): Promise<void> {
        const who = await this.describeAdvertiser(campaign.advertiserId);
        const days = `${extension.days} ${extension.days === 1 ? 'day' : 'days'}`;
        await this.notify({
            type: 'extension_request',
            title: `Extension request: ${campaign.name}`,
            message: `${who} asked to extend ${campaign.name} by ${days}, to ${extension.newEndDate}, and paid ${extension.amount.toLocaleString()} points.`,
            advertiserId: campaign.advertiserId,
            campaignId: campaign.id,
        });
    }

    /** A new account signed up and is waiting to be verified. */
    async advertiserSignedUp(advertiser: { id: string; name: string; type: string }): Promise<void> {
        const kind = advertiser.type === 'agency' ? 'agency' : 'advertiser';
        await this.notify({
            type: 'advertiser_signup',
            title: `New ${kind}: ${advertiser.name}`,
            message: `${advertiser.name} signed up as an ${kind}. Verify the account so they can log in.`,
            advertiserId: advertiser.id,
        });
    }

    /**
     * Records an alert for the admins. Called after the action it reports has committed, and never throws:
     * a failed alert must not fail the payment, request or sign-up it is about. A repeated dedupeKey is skipped.
     */
    async notify(input: AdminNotificationInput): Promise<void> {
        try {
            const adId = input.adId ?? (input.campaignId ? await this.adIdFor(input.campaignId) : null);
            await this.repository
                .createQueryBuilder()
                .insert()
                .into(AdminNotification)
                .values({ ...input, adId })
                .orIgnore()
                .execute();
        } catch (error) {
            this.logger.error(`Could not record admin notification "${input.title}": ${error.message}`);
        }
    }

    /** Newest first, with the advertiser's name for the list. */
    async findAll(): Promise<AdminNotification[]> {
        return this.repository.find({
            relations: { advertiser: true },
            select: { advertiser: { id: true, name: true, type: true } },
            order: { createdAt: 'DESC' },
        });
    }

    /**
     * Marks an alert read once its work is done (an ad reviewed, an extension decided, an account verified),
     * so unread means "still waiting". Never throws, like notify().
     */
    async resolve(type: AdminNotificationType, ref: { campaignId?: string; advertiserId?: string }): Promise<void> {
        try {
            if (!ref.campaignId && !ref.advertiserId) return;
            await this.repository.update(
                { type, read: false, ...(ref.campaignId ? { campaignId: ref.campaignId } : {}), ...(ref.advertiserId ? { advertiserId: ref.advertiserId } : {}) },
                { read: true },
            );
        } catch (error) {
            this.logger.error(`Could not clear ${type} alerts: ${error.message}`);
        }
    }

    async markAsRead(id: string): Promise<AdminNotification> {
        const notification = await this.repository.findOneBy({ id });
        if (!notification) {
            throw new NotFoundException('Notification not found');
        }
        notification.read = true;
        return this.repository.save(notification);
    }

    async markAllAsRead(): Promise<{ updated: number }> {
        const result = await this.repository.update({ read: false }, { read: true });
        return { updated: result.affected ?? 0 };
    }

    /** Each morning, alerts once per campaign and end date; an extension moves the date, so it alerts again. */
    @Cron(CronExpression.EVERY_DAY_AT_8AM)
    async alertCampaignsEndingSoon(): Promise<void> {
        try {
            const today = new Date();
            const horizon = new Date();
            horizon.setDate(horizon.getDate() + ENDING_SOON_DAYS);
            const ending: { campaignId: string; campaignName: string; advertiserId: string; advertiserName: string; endDate: string }[] =
                await this.campaignRepository
                    .createQueryBuilder('campaign')
                    .innerJoin('campaign.advertiser', 'advertiser')
                    .select('campaign.id', 'campaignId')
                    .addSelect('campaign.name', 'campaignName')
                    .addSelect('advertiser.id', 'advertiserId')
                    .addSelect('advertiser.name', 'advertiserName')
                    .addSelect("TO_CHAR(campaign.endDate, 'YYYY-MM-DD')", 'endDate')
                    .where('campaign.status = :status', { status: 'active' })
                    .andWhere('campaign.endDate BETWEEN :today AND :horizon', {
                        today: localDateString(today),
                        horizon: localDateString(horizon),
                    })
                    .getRawMany();

            for (const c of ending) {
                await this.notify({
                    type: 'campaign_ending',
                    title: `${c.campaignName} ends on ${c.endDate}`,
                    message: `${c.advertiserName}'s campaign ${c.campaignName} ends on ${c.endDate}. A good moment to suggest an extension.`,
                    advertiserId: c.advertiserId,
                    campaignId: c.campaignId,
                    dedupeKey: `campaign_ending:${c.campaignId}:${c.endDate}`,
                });
            }
        } catch (error) {
            this.logger.error(`Ending-soon alerts failed: ${error.message}`);
        }
    }

    /** "Acme" or, for an agency's client, "Acme (via Big Agency)". */
    private async describeAdvertiser(advertiserId: string): Promise<string> {
        try {
            const advertiser = await this.advertiserRepository.findOne({
                where: { id: advertiserId },
                relations: { agency: true },
                select: { id: true, name: true, agency: { id: true, name: true } },
            });
            if (!advertiser) return 'An advertiser';
            return advertiser.agency ? `${advertiser.name} (via ${advertiser.agency.name})` : advertiser.name;
        } catch {
            return 'An advertiser';
        }
    }

    private async adIdFor(campaignId: string): Promise<string | null> {
        const rows: { id: string }[] = await this.repository.query(
            'SELECT ads.id FROM ads INNER JOIN ad_sets ON ad_sets.id = ads.ad_set_id WHERE ad_sets.campaign_id = $1 LIMIT 1',
            [campaignId],
        );
        return rows[0]?.id ?? null;
    }
}
