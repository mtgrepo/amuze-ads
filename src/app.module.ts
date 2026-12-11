import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AdvertiserModule } from './advertisers/advertiser.module';
import { AdminUserModule } from './admin-users/admin-user.module';
import { AdvertiserProfilesModule } from './advertiser-profile/advertiser-profiles.module';
import { AuthModule } from './auth/auth.module';
import { MinioModule } from './minio/minio.module';
import { TransactionModule } from './transactions/transaction.module';
import { NotificationModule } from './notifications/notification.module';
import { AdminNotificationModule } from './admin-notifications/admin-notification.module';
import { SystemConfigsModule } from './system-configs/system-configs.module';
import { AdModule } from './ads/ad.module';
import { DailyAdStatsModule } from './daily-ad-stats/daily-ad-stats.module';
import { CampaignModule } from './campaigns/campaign.module';
import { AdSetsModule } from './ad-sets/ad-sets.module';
import { AdCreativeModule } from './ad-creatives/ad-creative.module';
import { AdServingModule } from './ad-serving/ad-serving.module';
import { PointsModule } from './points/points.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { CampaignExtensionModule } from './campaign-extensions/campaign-extension.module';
import { AdPackageModule } from './ad-packages/ad-package.module';
import { CampaignObjectiveModule } from './campaign-objectives/campaign-objective.module';
import { PresignedUrlInterceptor } from './common/interceptors/presigned-url.interceptor';
import { ScheduleModule } from '@nestjs/schedule';
import { ClsModule } from 'nestjs-cls';
import { MediaModule } from './media/media.module';
import { ActivityModule } from './activity/activity.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    // A per-request store, so the activity log knows who is acting (see ActorInterceptor).
    ClsModule.forRoot({ global: true, middleware: { mount: true } }),
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get('DB_HOST'),
        port: config.get('DB_PORT'),
        username: config.get('DB_USER'),
        password: config.get('DB_PASS'),
        database: config.get('DB_NAME'),
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        migrations: [__dirname + '/migrations/*{.ts,.js}'],
        autoLoadEntities: true,
        synchronize: false,
        logging: process.env.NODE_ENV !== 'production',
        ssl: config.get('DB_SSL') === 'true' ? { rejectUnauthorized: false } : false,
      })
    }),
    MinioModule,
    MediaModule,
    AdvertiserModule,
    AdvertiserProfilesModule,
    AdminUserModule,
    AuthModule,
    TransactionModule,
    NotificationModule,
    AdminNotificationModule,
    SystemConfigsModule,
    AdModule,
    DailyAdStatsModule,
    CampaignModule,
    AdSetsModule,
    AdCreativeModule,
    AdServingModule,
    PointsModule,
    DashboardModule,
    CampaignExtensionModule,
    AdPackageModule,
    CampaignObjectiveModule,
    ActivityModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_INTERCEPTOR,
      useClass: PresignedUrlInterceptor,
    },
  ],
})
export class AppModule {}
