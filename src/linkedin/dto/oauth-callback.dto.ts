import { IsString, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class OAuthCallbackDto {
  @ApiProperty({
    description: 'Authorization code received from LinkedIn OAuth callback',
    example: 'AQT...',
  })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiProperty({
    description: 'State parameter for CSRF protection',
    example: 'random-state-string',
  })
  @IsString()
  @IsNotEmpty()
  state: string;
}

