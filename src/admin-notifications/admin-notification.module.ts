import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Campaign } from "src/campaigns/entities/campaign.entity";
import { Advertiser } from "src/advertisers/entities/advertiser.entity";
import { AdminNotification } from "./entities/admin-notification.entity";
import { AdminNotificationService } from "./admin-notification.service";
import { AdminNotificationController } from "./admin-notification.controller";

@Module({
    imports: [TypeOrmModule.forFeature([AdminNotification, Campaign, Advertiser])],
    providers: [AdminNotificationService],
    controllers: [AdminNotificationController],
    exports: [AdminNotificationService],
})
export class AdminNotificationModule {}
