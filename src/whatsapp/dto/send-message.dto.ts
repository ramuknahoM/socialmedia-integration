import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, Matches, MinLength, MaxLength } from 'class-validator';

export class SendMessageDto {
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
    description: 'Message text to send',
    example: 'Hello from NestJS WhatsApp POC! 😎',
    minLength: 1,
    maxLength: 1600,
  })
  @IsString()
  @IsNotEmpty({ message: 'Message text is required' })
  @MinLength(1, { message: 'Message cannot be empty' })
  @MaxLength(1600, { message: 'Message cannot exceed 1600 characters' })
  message: string;
}

export class SendMessageResponseDto {
  @ApiProperty({ example: 'Message sent' })
  status: string;

  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: 'SMxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' })
  messageSid: string;
}

