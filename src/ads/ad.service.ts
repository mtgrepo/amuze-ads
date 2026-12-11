import { Injectable, NotAcceptableException, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Ad } from "./entities/ad.entity";
import { Repository } from "typeorm";
import { AdSet } from "src/ad-sets/entities/ad-sets.entity";
import { UpdateAdSetsDTO } from "src/ad-sets/dto/update-ad-sets.dto";
import { CreateAdDto } from "./dto/create-ad.dto";
import { CampaignService } from "src/campaigns/campaign.service";
import { ActivityService } from "src/activity/activity.service";

@Injectable()
export class AdService {
    constructor(
        @InjectRepository(Ad)
        private adRepository: Repository<Ad>,
        @InjectRepository(AdSet)
        private adSetRepository: Repository<AdSet>,
        private readonly campaignService: CampaignService,
        private readonly activity: ActivityService
    ) {}

    async createAd(dto: CreateAdDto): Promise<Ad> {
        try {
            // An ad added to an unpaid (draft) campaign stays draft; it's released by paying the campaign.
            const adSet = await this.adSetRepository.findOne({ where: { id: dto.adSetId }, relations: ['campaign'] });
            const ad = this.adRepository.create({
                adSetId: dto.adSetId,
                adCreativeId: dto.adCreativeId,
                adType: dto.adType,
                status: adSet?.campaign?.status === 'draft' ? 'draft' : 'pending',
            });
            const savedAd = await this.adRepository.save(ad);

            return savedAd;
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    async findAdList(advertiserIds?: string[]): Promise<Ad[]> {
        try {
            if (advertiserIds && advertiserIds.length === 0) return [];

            const data = await this.adRepository
            .createQueryBuilder('ads')
            .leftJoin('ads.adSet', 'adSet')
            .leftJoin('adSet.campaign', 'campaign')
            .leftJoin('campaign.advertiser', 'advertiser')
            // The list's "Edit budget" dialog needs the package id and, for watch objectives, the asset type.
            .leftJoin('ads.adCreative', 'adCreative')
            // The list's "Package and paid" column itemises each objective bought.
            .leftJoin('campaign.objectives', 'objectives')
            .where(advertiserIds ? 'advertiser.id IN (:...advertiserIds)' : '1=1', { advertiserIds })
            .addSelect(['adSet.ageMin', 'adSet.ageMax', 'adSet.gender', 'campaign.id', 'campaign.name', 'campaign.packageId', 'campaign.packageName', 'campaign.packageDays', 'campaign.packagePrice', 'campaign.packageQuantity', 'campaign.planCost', 'campaign.objectiveCost', 'campaign.totalBudget', 'campaign.startDate', 'campaign.endDate', 'campaign.status', 'advertiser.id', 'advertiser.name', 'adCreative.id', 'adCreative.assetType', 'objectives.id', 'objectives.objectiveType', 'objectives.targetCount', 'objectives.cost'])
            .getMany();

            return data;
        } catch (error) {
            throw new NotAcceptableException(error.message);
        }
    }

    async findAdById(id: string): Promise<Ad> {
        try {
            const ad = await this.adRepository.findOne({
                where: { id },
                relations: ['adSet', 'adSet.campaign', 'adSet.campaign.advertiser', 'adCreative'],
            });
            if (!ad) {
                throw new NotFoundException('Ad not found');
            }
            return ad;
        } catch (error) {
            if (error instanceof NotFoundException) throw error;
            throw new NotAcceptableException(error.message);
        }
    }

    async updateAd(id: string, dto: UpdateAdSetsDTO): Promise<Ad> {
        try {
            const ad = await this.findAdById(id);
            const before = { ...ad.adSet };
            Object.assign(ad.adSet, dto);
            await this.activity.withHistory((manager) => manager.save(ad.adSet), (saved) => {
                const changes = this.activity.diff(before, saved, ['ageMin', 'ageMax', 'gender']);
                return Object.keys(changes).length ? {
                    action: 'ad.audience_changed', entityType: 'ad', entityId: ad.id, campaignId: saved.campaignId,
                    advertiserId: ad.adSet.campaign?.advertiserId ?? null, summary: 'Audience changed', changes,
                } : null;
            });
            return await this.findAdById(id);
        } catch (error) {
            if (error instanceof NotFoundException) throw error;
            throw new NotAcceptableException(error.message);
        }
    }

    async approveAd(id: string): Promise<Ad> {
        const ad = await this.findAdById(id);
        if (ad.status !== 'pending') {
            throw new NotAcceptableException('Only pending ads can be approved');
        }
        if (ad.adSet?.campaign?.status === 'draft') {
            throw new NotAcceptableException('This ad has not been paid for yet');
        }
        // One transaction for the campaign and its ad, so they can't end up with different statuses.
        await this.campaignService.approveCampaign(ad.adSet.campaignId);
        return this.findAdById(id);
    }

    async rejectAd(id: string, reason: string): Promise<Ad> {
        const ad = await this.findAdById(id);
        if (ad.status !== 'pending') {
            throw new NotAcceptableException('Only pending ads can be rejected');
        }
        if (ad.adSet?.campaign?.status === 'draft') {
            throw new NotAcceptableException('This ad has not been paid for yet');
        }
        await this.campaignService.rejectCampaign(ad.adSet.campaignId, reason);
        return this.findAdById(id);
    }

    async updateStatus(id: string, status: string, reason?: string): Promise<Ad> {
        try {
            // The campaign's status change moves this ad with it in one transaction, and notifies after it commits.
            const ad = await this.findAdById(id);
            await this.campaignService.changeCampaignStatus(ad.adSet.campaignId, status, undefined, reason);
            return await this.findAdById(id);
        } catch (error) {
            if (error instanceof NotFoundException) throw error;
            throw new NotAcceptableException(error.message);
        }
    }
}
