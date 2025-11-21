import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Enable validation globally
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      exceptionFactory: (errors) => {
        const messages = errors.map((error) => {
          return Object.values(error.constraints || {}).join(', ');
        });
        return new ValidationPipe().createExceptionFactory()(errors);
      },
    }),
  );

  // Enable global exception filter
  app.useGlobalFilters(new HttpExceptionFilter());

  // Enable CORS for UI and file uploads
  app.enableCors({
    origin: true,
    credentials: true,
  });

  // Trust proxy for ngrok and other reverse proxies
  app.set('trust proxy', true);

  // Swagger Configuration
  const port = process.env.PORT ?? 3000;
  const config = new DocumentBuilder()
    .setTitle('Integrations Social API')
    .setDescription('API for social media integrations including WhatsApp messaging via Twilio, LinkedIn integration, and LINE messaging')
    .setVersion('1.0')
    .addServer(`http://localhost:${port}`, 'Local development server')
    .addTag('app', 'Application endpoints')
    .addTag('whatsapp', 'WhatsApp messaging endpoints')
    .addTag('linkedin', 'LinkedIn integration endpoints')
    .addTag('line', 'LINE messaging endpoints')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      displayRequestDuration: true,
      filter: true,
      showExtensions: true,
      showCommonExtensions: true,
    },
    customSiteTitle: 'Integrations Social API Documentation',
    customCss: '.swagger-ui .topbar { display: none }',
    customfavIcon: '/favicon.ico',
  });

  // Expose Swagger JSON
  app.getHttpAdapter().get('/api-json', (req: any, res: any) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(document);
  });

  // Serve UI static files
  app.useStaticAssets(join(__dirname, '..', 'ui'), {
    prefix: '/ui',
  });

  // Serve home page (index.html)
  app.getHttpAdapter().get('/ui', (req: any, res: any) => {
    res.sendFile(join(__dirname, '..', 'ui', 'index.html'));
  });

  // Serve WhatsApp UI
  app.getHttpAdapter().get('/ui/whatsapp', (req: any, res: any) => {
    res.sendFile(join(__dirname, '..', 'ui', 'whatsapp.html'));
  });

  // Serve LinkedIn UI
  app.getHttpAdapter().get('/ui/linkedin', (req: any, res: any) => {
    res.sendFile(join(__dirname, '..', 'ui', 'linkedin.html'));
  });

  // Serve LINE UI
  app.getHttpAdapter().get('/ui/line', (req: any, res: any) => {
    res.sendFile(join(__dirname, '..', 'ui', 'line.html'));
  });

  // Redirect root to UI home
  app.getHttpAdapter().get('/', (req: any, res: any) => {
    res.redirect('/ui');
  });

  await app.listen(port);
  console.log('\n' + '='.repeat(60));
  console.log('🚀 Application is running!');
  console.log('='.repeat(60));
  console.log(`💬 Conversation UI: http://localhost:${port}/ui (or http://localhost:${port}/)`);
  console.log(`📍 Server: http://localhost:${port}`);
  console.log(`📚 Swagger UI: http://localhost:${port}/api`);
  console.log(`📄 Swagger JSON: http://localhost:${port}/api-json`);
  console.log(`📩 Webhook: http://localhost:${port}/whatsapp/incoming`);
  console.log('='.repeat(60));
  
  // Check for PUBLIC_URL environment variable
  const publicUrl = process.env.PUBLIC_URL || process.env.NGROK_URL;
  const isRailway = process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_SERVICE_NAME;
  
  if (publicUrl) {
    console.log(`\n✅ Public URL configured: ${publicUrl}`);
    console.log(`   File uploads will use this URL for Twilio access.`);
    if (isRailway) {
      console.log(`   🚂 Running on Railway.app`);
      console.log(`   📩 Webhook URL: ${publicUrl}/whatsapp/incoming`);
      console.log(`   🔗 LINE Webhook: ${publicUrl}/line/webhook`);
    }
  } else {
    if (isRailway) {
      console.log('\n⚠️  PUBLIC_URL not set in Railway environment variables.');
      console.log('   Please set PUBLIC_URL in Railway → Variables tab.');
      console.log('   Get your URL from Railway → Settings → Domains');
    } else {
      console.log('\n⚠️  PUBLIC_URL not set. For file uploads to work with Twilio:');
      console.log('   1. Start ngrok: ngrok http 3000');
      console.log('   2. Set PUBLIC_URL in .env: PUBLIC_URL=https://your-ngrok-url.ngrok-free.dev');
      console.log('   3. Or access UI through ngrok URL (auto-detected)');
    }
  }
  
  if (!isRailway) {
    console.log('\n💡 Real-Time Testing:');
    console.log('   1. ✅ ngrok should be running: ngrok http 3000');
    console.log('   2. Configure webhook in Twilio Console with your ngrok URL');
    console.log('   3. Webhook URL: https://your-ngrok-url.ngrok-free.dev/whatsapp/incoming');
    console.log('   4. Open Conversation UI: http://localhost:3000/ui');
    console.log('   5. Send/receive messages - see them in UI and terminal!');
    console.log('   6. Run: .\\test-realtime.ps1 for interactive testing');
    console.log('   7. Check ngrok web UI: http://127.0.0.1:4040\n');
  }
  console.log('📋 Monitor incoming messages in real-time below:\n');
}
bootstrap();
