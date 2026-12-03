import { BadRequestException, Body, Controller, Get, NotFoundException, Post, Query, UseGuards } from "@nestjs/common";
import { AD_TYPES, type AdType } from "src/ads/ad-formats";
import { ApiKeyGuard } from "./api-key.guard";
import { AdServingService } from "./ad-serving.service";
import { TrackEventDto } from "./dto/track-event.dto";

/** "Reward Video", "reward-video" and "REWARD_VIDEO" all mean reward_video. */
const normalizeKey = (value?: string) => (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');

/** A whole number of years, or nothing when the app sends no age ("", "null", "undefined"). */
function parseAge(value?: string): number | undefined {
    const age = Number(value);
    return value?.trim() && Number.isInteger(age) && age >= 0 ? age : undefined;
}

/** male/female in any case (M/F too). Anything else matches only ads for everyone. */
function normalizeGender(value?: string): string | undefined {
    const gender = (value ?? '').trim().toLowerCase();
    if (!gender || gender === 'all' || gender === 'null' || gender === 'undefined') return undefined;
    return { m: 'male', f: 'female' }[gender] ?? gender;
}

@UseGuards(ApiKeyGuard)
@Controller('ad-serving')
export class AdServingController {
    constructor(private readonly adServingService: AdServingService) {}

    /**
     * One ad of the type the app is about to show. Ads are chosen by type only; a `placement` sent by older
     * app versions is ignored.
     */
    @Get()
    async serve(
        @Query('type') type?: string,
        @Query('age') age?: string,
        @Query('gender') gender?: string,
    ) {
        const adType = normalizeKey(type);
        if (!AD_TYPES.includes(adType as AdType)) {
            throw new BadRequestException(`type is required and must be one of: ${AD_TYPES.join(', ')}`);
        }
        const result = await this.adServingService.findServableAd({
            adType,
            age: parseAge(age),
            gender: normalizeGender(gender),
        });

        if (!result) {
            throw new NotFoundException('No servable ad for this type/targeting');
        }

        return {
            data: result,
            message: 'Servable ad found',
        };
    }

    @Post('track')
    async track(@Body() body: TrackEventDto) {
        await this.adServingService.trackEvent(body.adId, body.event, body.userId, body.age, body.gender);
        return {
            message: 'Event tracked',
        };
    }
}
