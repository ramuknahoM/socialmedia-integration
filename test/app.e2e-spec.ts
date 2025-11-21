import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/api/test (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/test')
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty('status', 'success');
        expect(res.body).toHaveProperty('message', 'API is working correctly');
        expect(res.body).toHaveProperty('timestamp');
        expect(res.body).toHaveProperty('data');
        expect(res.body.data).toHaveProperty('version', '1.0.0');
      });
  });

  it('/healthcheck (GET)', () => {
    return request(app.getHttpServer())
      .get('/healthcheck')
      .expect(200)
      .expect((res) => {
        expect(res.text).toContain('HEALTHCHECK:');
        expect(res.text).toContain('ARGS:');
        expect(res.text).toContain('success HEALTH CARE');
      });
  });
});
