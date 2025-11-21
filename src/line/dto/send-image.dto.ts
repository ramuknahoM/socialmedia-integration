import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsUrl } from 'class-validator';

export class SendImageDto {
  @ApiProperty({
    description: 'LINE user ID',
    example: 'U1234567890abcdef1234567890abcdef',
  })
  @IsString()
  @IsNotEmpty({ message: 'User ID (to) is required' })
  to: string;

  @ApiProperty({
    description: 'Image URL (must be HTTPS)',
    example: 'https://example.com/image.jpg',
  })
  @IsString()
  @IsNotEmpty({ message: 'Image URL is required' })
  @IsUrl({ protocols: ['https'], require_protocol: true })
  imageUrl: string;

  @ApiProperty({
    description: 'Preview image URL (optional)',
    example: 'https://example.com/preview.jpg',
    required: false,
  })
  @IsString()
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  previewUrl?: string;
}

export class SendImageResponseDto {
  @ApiProperty({ example: 'Image sent' })
  status: string;

  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: '1234567890' })
  messageId: string;
}

