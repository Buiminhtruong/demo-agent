import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

// `customize` để thay provider (vd đồng hồ cố định: overrideProvider(Clock)).
export async function createTestApp(
  customize: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
): Promise<INestApplication> {
  const moduleRef = await customize(
    Test.createTestingModule({ imports: [AppModule] }),
  ).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

export async function resetDb(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const [{ db: dbName }] = await dataSource.query(
    'SELECT current_database() AS db',
  );
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `resetDb từ chối chạy: database "${dbName}" không phải DB test (tên phải kết thúc bằng _test)`,
    );
  }
  const tables = dataSource.entityMetadatas
    .map((meta) => `"${meta.tableName}"`)
    .join(', ');
  if (!tables) return;
  await dataSource.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
}
