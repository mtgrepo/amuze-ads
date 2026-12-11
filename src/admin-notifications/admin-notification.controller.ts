import { Controller, Get, Param, ParseUUIDPipe, Patch, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { RolesGuard } from "src/auth/roles.guard";
import { Roles } from "src/auth/roles.decorator";
import { AdminNotificationService } from "./admin-notification.service";

/** The admins' shared inbox. Admins only. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('admin-notifications')
export class AdminNotificationController {
    constructor(private readonly adminNotificationService: AdminNotificationService) {}

    @Get()
    async findAll() {
        return {
            data: await this.adminNotificationService.findAll(),
            message: 'Admin notifications retrieved successfully',
        };
    }

    // Declared before ':id/read' so "read-all" is never taken for an id.
    @Patch('read-all')
    async markAllAsRead() {
        return {
            data: await this.adminNotificationService.markAllAsRead(),
            message: 'All admin notifications marked as read',
        };
    }

    @Patch(':id/read')
    async markAsRead(@Param('id', ParseUUIDPipe) id: string) {
        return {
            data: await this.adminNotificationService.markAsRead(id),
            message: 'Admin notification marked as read',
        };
    }
}
