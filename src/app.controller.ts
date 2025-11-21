import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { AppService } from './app.service';
import { TestResponseDto } from './app/dto/test-response.dto';

@ApiTags('app')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @ApiOperation({ summary: 'Root endpoint', description: 'Returns a simple "Hello World!" message' })
  @ApiResponse({ status: 200, description: 'Returns "Hello World!"', type: String })
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('api/test')
  @ApiOperation({
    summary: 'Test API endpoint',
    description: 'Returns API status and information including version and environment',
  })
  @ApiResponse({
    status: 200,
    description: 'API test response with status and metadata',
    type: TestResponseDto,
  })
  getTest() {
    return {
      status: 'success',
      message: 'API is working correctly',
      timestamp: new Date().toISOString(),
      data: {
        version: '1.0.0',
        environment: process.env.NODE_ENV || 'development',
      },
    };
  }

  @Get('/healthcheck')
  @ApiOperation({
    summary: 'Health check endpoint',
    description: 'Returns health check status with environment variables and current timestamp',
  })
  @ApiResponse({
    status: 200,
    description: 'Health check response with environment variables and timestamp',
    type: String,
    example: 'HEALTHCHECK:ok ARGS:development } success HEALTH CARE 11-12-2025 2:21 PM',
  })
  healthcheck(): string {
    const now = new Date();
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = now.getFullYear();
    const hours = now.getHours();
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const displayHours = hours % 12 || 12;

    const dateTime = `${day}-${month}-${year} ${displayHours}:${minutes} ${ampm}`;

    return `HEALTHCHECK:${process.env.HEALTH || ''} ARGS:${process.env.NODE_ENV || 'development'} } success HEALTH CARE ${dateTime}`;
  }
}
