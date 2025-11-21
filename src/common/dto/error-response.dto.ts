import { ApiProperty } from '@nestjs/swagger';

export class ErrorResponseDto {
  @ApiProperty({ example: 'error', description: 'Status of the response' })
  status: string;

  @ApiProperty({
    example: 'Error message describing what went wrong',
    description: 'Detailed error message',
  })
  message: string;

  @ApiProperty({
    example: 'ValidationError',
    description: 'Error type or code',
    required: false,
  })
  error?: string;

  @ApiProperty({
    example: ['to must be a string', 'message should not be empty'],
    description: 'Validation errors if any',
    required: false,
    type: [String],
  })
  errors?: string[];
}

