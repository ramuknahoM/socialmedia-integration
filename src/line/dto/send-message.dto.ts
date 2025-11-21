import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, MinLength, MaxLength } from 'class-validator';

export class LineSendMessageDto {
  @ApiProperty({
    description: 'LINE user ID',
    example: 'U1234567890abcdef1234567890abcdef',
  })
  @IsString()
  @IsNotEmpty({ message: 'User ID (to) is required' })
  to: string;

  @ApiProperty({
    description: 'Message text to send',
    example: 'Hello from LINE integration! 😎',
    minLength: 1,
    maxLength: 5000,
  })
  @IsString()
  @IsNotEmpty({ message: 'Message text is required' })
  @MinLength(1, { message: 'Message cannot be empty' })
  @MaxLength(5000, { message: 'Message cannot exceed 5000 characters' })
  message: string;
}

export class LineSendMessageResponseDto {
  @ApiProperty({ example: 'Message sent' })
  status: string;

  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: '1234567890' })
  messageId: string;
}

