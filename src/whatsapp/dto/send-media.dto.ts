import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsUrl } from 'class-validator';

export class SendMediaDto {
  @ApiProperty({
    description: 'Phone number to send media to (with country code, e.g., +917418288117)',
    example: '+917418288117',
  })
  @IsString()
  @IsNotEmpty()
  to: string;

  @ApiProperty({
    description:
      'Publicly accessible URL of the media file (image, video, audio, or document)',
    example: 'https://example.com/image.jpg',
  })
  @IsString()
  @IsNotEmpty()
  @IsUrl()
  mediaUrl: string;

  @ApiProperty({
    description:
      'Optional text message (only supported for images, ignored for other media types)',
    example: 'Check out this image!',
    required: false,
  })
  @IsString()
  @IsOptional()
  message?: string;

  @ApiProperty({
    description: 'Optional original filename of the media file',
    example: 'image.jpg',
    required: false,
  })
  @IsString()
  @IsOptional()
  filename?: string;

  @ApiProperty({
    description: 'Optional file size in bytes',
    example: 102400,
    required: false,
  })
  @IsOptional()
  fileSize?: number;

  @ApiProperty({
    description: 'Optional width in pixels (for images/videos)',
    example: 1920,
    required: false,
  })
  @IsOptional()
  width?: number;

  @ApiProperty({
    description: 'Optional height in pixels (for images/videos)',
    example: 1080,
    required: false,
  })
  @IsOptional()
  height?: number;

  @ApiProperty({
    description: 'Optional duration in seconds (for videos/audio)',
    example: 30,
    required: false,
  })
  @IsOptional()
  duration?: number;

  @ApiProperty({
    description: 'Optional media SID from Twilio',
    example: 'MExxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    required: false,
  })
  @IsString()
  @IsOptional()
  mediaSid?: string;

  @ApiProperty({
    description: 'Optional metadata object for additional attachment information',
    required: false,
  })
  @IsOptional()
  metadata?: any;
}

export class SendMediaResponseDto {
  @ApiProperty({
    description: 'Status of the media message',
    example: 'Media message sent',
  })
  status: string;

  @ApiProperty({
    description: 'Whether the message was sent successfully',
    example: true,
  })
  success: boolean;

  @ApiProperty({
    description: 'Twilio Message SID',
    example: 'SMxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  })
  messageSid: string;
}

