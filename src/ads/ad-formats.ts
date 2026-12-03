/**
 * Which asset types each ad type takes. The AMUZE app requests ads by ad type.
 * Keep in sync with ad_formats.ts in both portals.
 */
export const AD_FORMATS = {
    banner: ['image'],
    interstitial: ['image', 'video'],
    reward_video: ['video'],
    native: ['image', 'video'],
    pop_ups: ['image'],
} as const satisfies Record<string, readonly ('image' | 'video')[]>;

export type AdType = keyof typeof AD_FORMATS;

export const AD_TYPES = Object.keys(AD_FORMATS) as AdType[];

/** Whether this ad type can use this kind of asset. */
export function isAllowedFormat(adType: string, assetType: string): boolean {
    const assets = AD_FORMATS[adType as AdType] as readonly string[] | undefined;
    return assets?.includes(assetType) ?? false;
}
