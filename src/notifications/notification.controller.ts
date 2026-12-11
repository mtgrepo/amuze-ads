import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common";
import { NotificationService } from "./notification.service";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { RolesGuard } from "src/auth/roles.guard";
import { Roles } from "src/auth/roles.decorator";
import { CurrentUser } from "src/auth/current-user.decorator";
import type { CurrentUserPayload } from "src/auth/current-user.decorator";
import { CreateNotificationDTO } from "./dto/create-notification.dto";

/**
 * Advertisers' own messages. Each account reads only its own inbox; admins can read any.
 * Agencies need nothing extra: their clients' messages are already stored under the agency's id.
 */
function assertOwnInbox(user: CurrentUserPayload, advertiserId: string): void {
    if (user.role !== 'admin' && user.id !== advertiserId) {
        throw new ForbiddenException('You cannot access these notifications');
    }
}

@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationController {
    constructor(private readonly notificationService: NotificationService) {}

    @UseGuards(RolesGuard)
    @Roles('admin')
    @Post()
    async create(@Body() notificationData: CreateNotificationDTO) {
        const notification = await this.notificationService.createNotification(notificationData);
        return {
            data: notification,
            message: 'Notification created successfully',
        }
    }

    /** Every advertiser's messages: admins only. */
    @UseGuards(RolesGuard)
    @Roles('admin')
    @Get()
    async findAll() {
        const notifications = await this.notificationService.findNotifications();
        return {
            data: notifications,
            message: 'Notifications retrieved successfully',
        }
    }

    @Get(':advertiserId')
    async findByAdvertiser(@CurrentUser() user: CurrentUserPayload, @Param('advertiserId', ParseUUIDPipe) advertiserId: string) {
        assertOwnInbox(user, advertiserId);
        const notifications = await this.notificationService.findNotificationsByAdvertiser(advertiserId);
        return {
            data: notifications,
            message: 'Notifications retrieved successfully',
        }
    }

    @Patch('read/:notificationId')
    async markAsRead(@CurrentUser() user: CurrentUserPayload, @Param('notificationId', ParseUUIDPipe) notificationId: string) {
        const notification = await this.notificationService.markAsRead(notificationId, (owner) => assertOwnInbox(user, owner));
        return {
            data: notification,
            message: 'Notification marked as read successfully',
        }
    }

    @Patch('read-all/:advertiserId')
    async markAllAsRead(@CurrentUser() user: CurrentUserPayload, @Param('advertiserId', ParseUUIDPipe) advertiserId: string) {
        assertOwnInbox(user, advertiserId);
        const notifications = await this.notificationService.markAsAllRead(advertiserId);
        return {
            data: notifications,
            message: 'All notifications marked as read successfully',
        }
    }

}
