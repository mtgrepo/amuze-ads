import { BadRequestException } from "@nestjs/common";
import { imageSize } from "image-size";

/**
 * Banner images are 5:1. The portals crop to this in the browser; this check is the safety net for
 * anything else that reaches the API. Keep in sync with banner_size.ts in both portals.
 */
export const BANNER_RATIO = 5;
export const BANNER_MIN_WIDTH = 1000;
export const BANNER_MIN_HEIGHT = 200;
/** Allowed drift from exactly 5:1, for rounding in other tools' crops. */
const RATIO_TOLERANCE = 0.01;

/** Throws unless the uploaded image is 5:1 and at least 1000 × 200 px. */
export function assertBannerImage(file: Express.Multer.File): void {
    let width: number;
    let height: number;
    try {
        const size = imageSize(file.buffer);
        // EXIF orientations 5–8 are stored rotated: the picture people see is the other way round.
        const rotated = (size.orientation ?? 1) >= 5;
        width = rotated ? size.height : size.width;
        height = rotated ? size.width : size.height;
    } catch {
        throw new BadRequestException("This file isn't an image we can read");
    }
    if (!width || !height) {
        throw new BadRequestException("This file isn't an image we can read");
    }
    if (Math.abs(width / height - BANNER_RATIO) / BANNER_RATIO > RATIO_TOLERANCE) {
        throw new BadRequestException(`Banner images must be 5:1 (for example 1500 × 300 px). This one is ${width} × ${height} px.`);
    }
    if (width < BANNER_MIN_WIDTH || height < BANNER_MIN_HEIGHT) {
        throw new BadRequestException(`Banner images must be at least ${BANNER_MIN_WIDTH} × ${BANNER_MIN_HEIGHT} px. This one is ${width} × ${height} px.`);
    }
}
