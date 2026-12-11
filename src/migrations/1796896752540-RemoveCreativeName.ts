import { MigrationInterface, QueryRunner } from "typeorm";

export class RemoveCreativeName1796896752540 implements MigrationInterface {
    name = 'RemoveCreativeName1796896752540'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ad_creatives" DROP COLUMN "name"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ad_creatives" ADD "name" character varying(255) NOT NULL`);
    }

}
