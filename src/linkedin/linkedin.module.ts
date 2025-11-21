import { Module } from '@nestjs/common';
import { LinkedInController } from './linkedin.controller';
import { LinkedInOAuthService } from './services/linkedin-oauth.service';
import { LinkedInTokenService } from './services/linkedin-token.service';
import { LinkedInFindService } from './services/linkedin-find.service';
import { LinkedInDatabaseService } from './services/linkedin-database.service';
import { LinkedInAudienceService } from './services/linkedin-audience.service';

@Module({
  controllers: [LinkedInController],
  providers: [
    LinkedInDatabaseService,
    LinkedInOAuthService,
    LinkedInTokenService,
    LinkedInFindService,
    LinkedInAudienceService,
  ],
  exports: [
    LinkedInDatabaseService,
    LinkedInOAuthService,
    LinkedInTokenService,
    LinkedInFindService,
    LinkedInAudienceService,
  ],
})
export class LinkedInModule {}

