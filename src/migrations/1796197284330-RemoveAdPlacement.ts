import { MigrationInterface, QueryRunner } from "typeorm";

export class RemoveAdPlacement1796197284330 implements MigrationInterface {
    name = 'RemoveAdPlacement1796197284330'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ads" DROP COLUMN "placement_key"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ads" ADD "placement_key" character varying(50) NOT NULL`);
    }

}
