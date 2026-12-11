import { Advertiser } from "src/advertisers/entities/advertiser.entity";
import { Campaign } from "src/campaigns/entities/campaign.entity";
import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";

export const ADMIN_NOTIFICATION_TYPES = ['ad_review', 'extension_request', 'campaign_ending', 'advertiser_signup'] as const;
export type AdminNotificationType = typeof ADMIN_NOTIFICATION_TYPES[number];

/**
 * Something an admin should know about. One inbox shared by every admin: reading it marks it read for all.
 * Advertisers' own messages live in `notifications`; this table is never shown to them.
 */
@Entity('admin_notifications')
export class AdminNotification {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ type: 'varchar', length: 40 })
    type: AdminNotificationType;

    @Column({ type: 'varchar', length: 255 })
    title: string;

    @Column({ type: 'text' })
    message: string;

    @Column({ type: 'uuid', name: 'advertiser_id', nullable: true })
    advertiserId: string | null;

    @ManyToOne(() => Advertiser, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'advertiser_id' })
    advertiser: Advertiser;

    @Column({ type: 'uuid', name: 'campaign_id', nullable: true })
    campaignId: string | null;

    @ManyToOne(() => Campaign, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'campaign_id' })
    campaign: Campaign;

    /** The campaign's ad, for linking to the ad page. Campaigns, ad sets and ads are 1:1:1. */
    @Column({ type: 'uuid', name: 'ad_id', nullable: true })
    adId: string | null;

    /** Stops the daily job from sending the same alert twice, e.g. `campaign_ending:<campaignId>:<endDate>`. */
    @Index({ unique: true })
    @Column({ type: 'varchar', length: 255, name: 'dedupe_key', nullable: true })
    dedupeKey: string | null;

    @Column({ type: 'boolean', default: false })
    read: boolean;

    @CreateDateColumn({ name: 'created_at' })
    createdAt: Date;
}
