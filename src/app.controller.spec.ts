import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('getTest', () => {
    it('should return test API response', () => {
      const result = appController.getTest();
      expect(result).toHaveProperty('status', 'success');
      expect(result).toHaveProperty('message', 'API is working correctly');
      expect(result).toHaveProperty('timestamp');
      expect(result).toHaveProperty('data');
      expect(result.data).toHaveProperty('version', '1.0.0');
      expect(result.data).toHaveProperty('environment');
    });
  });

  describe('healthcheck', () => {
    it('should return healthcheck string with environment variables and date', () => {
      const result = appController.healthcheck();
      expect(result).toContain('HEALTHCHECK:');
      expect(result).toContain('ARGS:');
      expect(result).toContain('success HEALTH CARE');
      expect(result).toMatch(/\d{2}-\d{2}-\d{4} \d{1,2}:\d{2} (AM|PM)/);
    });
  });
});
