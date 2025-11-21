import { ApiProperty } from '@nestjs/swagger';

export class TestResponseDto {
  @ApiProperty({ example: 'success' })
  status: string;

  @ApiProperty({ example: 'API is working correctly' })
  message: string;

  @ApiProperty({ example: '2025-12-11T14:21:50.123Z' })
  timestamp: string;

  @ApiProperty({
    example: { version: '1.0.0', environment: 'development' },
  })
  data: {
    version: string;
    environment: string;
  };
}

