import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsObject,
  Matches,
} from 'class-validator';

export class SendTemplateDto {
  @ApiProperty({
    description: 'Phone number with country code (e.g., +1234567890)',
    example: '+917418288117',
    pattern: '^\\+[1-9]\\d{1,14}$',
  })
  @IsString()
  @IsNotEmpty({ message: 'Phone number (to) is required' })
  @Matches(/^\+[1-9]\d{1,14}$/, {
    message: 'Phone number must be in E.164 format (e.g., +1234567890)',
  })
  to: string;

  @ApiProperty({
    description: 'Twilio Content Template SID (starts with HX)',
    example: 'HXb5b62575e6e4ff6129ad7c8efe1f983e',
    pattern: '^HX[a-zA-Z0-9]{32}$',
  })
  @IsString()
  @IsNotEmpty({ message: 'Content SID is required' })
  @Matches(/^HX[a-zA-Z0-9]{32}$/, {
    message: 'Content SID must be a valid Twilio Content SID (starts with HX)',
  })
  contentSid: string;

  @ApiProperty({
    description: 'Template variables as JSON string or object',
    example: { '1': '12/1', '2': '3pm' },
    required: false,
  })
  @IsOptional()
  @IsObject({ message: 'Content variables must be an object or JSON string' })
  contentVariables?: string | Record<string, string>;
}

export class SendTemplateResponseDto {
  @ApiProperty({ example: 'Template message sent' })
  status: string;

  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: 'SMxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' })
  messageSid: string;
}

