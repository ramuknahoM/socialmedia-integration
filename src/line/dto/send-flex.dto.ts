import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsObject } from 'class-validator';

export class SendFlexDto {
  @ApiProperty({
    description: 'LINE user ID',
    example: 'U1234567890abcdef1234567890abcdef',
  })
  @IsString()
  @IsNotEmpty({ message: 'User ID (to) is required' })
  to: string;

  @ApiProperty({
    description: 'Flex message JSON (LINE Flex Message format)',
    example: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          {
            type: 'text',
            text: 'Hello, World!',
          },
        ],
      },
    },
  })
  @IsObject()
  @IsNotEmpty()
  flex: any;

  @ApiProperty({
    description: 'Alternative text for the flex message',
    example: 'Hello, World!',
    required: false,
  })
  @IsString()
  altText?: string;
}

export class SendFlexResponseDto {
  @ApiProperty({ example: 'Flex message sent' })
  status: string;

  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: '1234567890' })
  messageId: string;
}

