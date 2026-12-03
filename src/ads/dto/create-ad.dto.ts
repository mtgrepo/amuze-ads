import { IsIn, IsNotEmpty, IsString } from "class-validator";
import { AD_TYPES } from "../ad-formats";


export class CreateAdDto {
    @IsNotEmpty()
    @IsString()
    adSetId: string

    @IsNotEmpty()
    @IsString()
    adCreativeId: string

    @IsNotEmpty()
    @IsIn(AD_TYPES)
    adType: string
}
