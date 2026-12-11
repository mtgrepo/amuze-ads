import { MigrationInterface, QueryRunner } from "typeorm";

export class AdminNotifications1796958158515 implements MigrationInterface {
    name = 'AdminNotifications1796958158515'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "admin_notifications" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "type" character varying(40) NOT NULL, "title" character varying(255) NOT NULL, "message" text NOT NULL, "advertiser_id" uuid, "campaign_id" uuid, "ad_id" uuid, "dedupe_key" character varying(255), "read" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_1fecd1cab747b7ab6e850091901" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_5632c9383dc05ebce3789c4b60" ON "admin_notifications" ("dedupe_key") `);
        await queryRunner.query(`ALTER TABLE "admin_notifications" ADD CONSTRAINT "FK_6b4ba8f2225d4812d86a6579634" FOREIGN KEY ("advertiser_id") REFERENCES "advertisers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "admin_notifications" ADD CONSTRAINT "FK_8caaa6bb0195969d19f8d9a9345" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "admin_notifications" DROP CONSTRAINT "FK_8caaa6bb0195969d19f8d9a9345"`);
        await queryRunner.query(`ALTER TABLE "admin_notifications" DROP CONSTRAINT "FK_6b4ba8f2225d4812d86a6579634"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_5632c9383dc05ebce3789c4b60"`);
        await queryRunner.query(`DROP TABLE "admin_notifications"`);
    }

}
