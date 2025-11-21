import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsArray, ValidateNested, MinLength, MaxLength, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

export class ActionDto {
  @ApiProperty({ example: 'message', enum: ['message', 'uri', 'postback'] })
  @IsString()
  @IsNotEmpty()
  type: 'message' | 'uri' | 'postback';

  @ApiProperty({ example: 'Click me' })
  @IsString()
  @IsNotEmpty()
  label: string;

  @ApiProperty({ example: 'Button clicked', required: false })
  @IsString()
  @IsOptional()
  text?: string;

  @ApiProperty({ example: 'https://example.com', required: false })
  @IsString()
  @IsOptional()
  uri?: string;

  @ApiProperty({ example: 'action=click&button=1', required: false })
  @IsString()
  @IsOptional()
  data?: string;
}

export class SendButtonsDto {
  @ApiProperty({
    description: 'LINE user ID',
    example: 'U1234567890abcdef1234567890abcdef',
  })
  @IsString()
  @IsNotEmpty({ message: 'User ID (to) is required' })
  to: string;

  @ApiProperty({
    description: 'Message text',
    example: 'Please select an option:',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(160)
  message: string;

  @ApiProperty({
    description: 'Array of button actions (max 4)',
    type: [ActionDto],
    example: [
      { type: 'message', label: 'Option 1', text: 'Selected option 1' },
      { type: 'uri', label: 'Visit Website', uri: 'https://example.com' },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ActionDto)
  @MinLength(1, { message: 'At least one button is required' })
  @MaxLength(4, { message: 'Maximum 4 buttons allowed' })
  actions: ActionDto[];
}

export class SendButtonsResponseDto {
  @ApiProperty({ example: 'Buttons sent' })
  status: string;

  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: '1234567890' })
  messageId: string;
}

