import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsEnum, IsArray, ValidateNested, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

export enum TemplateType {
  CAROUSEL = 'carousel',
  CONFIRM = 'confirm',
  IMAGE_CAROUSEL = 'image_carousel',
}

export class ColumnDto {
  @ApiProperty({ example: 'Image' })
  @IsString()
  @IsNotEmpty()
  thumbnailImageUrl?: string;

  @ApiProperty({ example: 'Title' })
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiProperty({ example: 'Description' })
  @IsString()
  @IsOptional()
  text?: string;

  @ApiProperty({ example: [] })
  @IsArray()
  @IsOptional()
  actions?: any[];
}

export class LineSendTemplateDto {
  @ApiProperty({
    description: 'LINE user ID',
    example: 'U1234567890abcdef1234567890abcdef',
  })
  @IsString()
  @IsNotEmpty({ message: 'User ID (to) is required' })
  to: string;

  @ApiProperty({
    description: 'Template type',
    enum: TemplateType,
    example: TemplateType.CAROUSEL,
  })
  @IsEnum(TemplateType)
  @IsNotEmpty()
  templateType: TemplateType;

  @ApiProperty({
    description: 'Alternative text',
    example: 'Carousel template',
  })
  @IsString()
  @IsNotEmpty()
  altText: string;

  @ApiProperty({
    description: 'Template columns (for carousel)',
    type: [ColumnDto],
    required: false,
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ColumnDto)
  @IsOptional()
  columns?: ColumnDto[];

  @ApiProperty({
    description: 'Template data (JSON object)',
    required: false,
  })
  @IsOptional()
  templateData?: any;
}

export class LineSendTemplateResponseDto {
  @ApiProperty({ example: 'Template sent' })
  status: string;

  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: '1234567890' })
  messageId: string;
}

