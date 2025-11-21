// @ts-expect-error - MCP SDK uses ESM exports that TypeScript has trouble resolving at compile time
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
// @ts-ignore
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
// @ts-ignore
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
  // @ts-ignore
} from '@modelcontextprotocol/sdk/types.js';
// @ts-ignore
import { WhatsappService } from './whatsapp.service';
// @ts-ignore
import type { WhatsappMessageDbService } from './whatsapp-message-db.service';

/**
 * WhatsApp MCP Server
 * 
 * Exposes WhatsApp functionality as MCP tools that can be used by AI assistants
 * like Claude Desktop, Cursor, and other MCP-compatible clients.
 */
interface QuerySession {
  sessionId: string;
  phoneNumber: string;
  status: 'waiting_for_mode' | 'collecting_questions' | 'processing' | 'completed';
  selectedMode?: 'automation' | 'realtime' | 'manual';
  questions: Array<{ id: string; question: string; answer?: string }>;
  currentQuestionIndex: number;
  collectedData: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

export class WhatsappMcpServer {
  private server: Server;
  private whatsappService: WhatsappService;
  private messageDbService: WhatsappMessageDbService;
  private querySessions: Map<string, QuerySession> = new Map();

  constructor() {
    // Initialize WhatsApp service
    this.whatsappService = new WhatsappService();
    
    // Initialize message DB service
    // Note: This requires database services, so we'll handle initialization lazily
    this.messageDbService = null as any;

    // Create MCP server
    this.server = new Server(
      {
        name: 'whatsapp-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      },
    );

    this.setupHandlers();
  }

  private async ensureMessageDbService() {
    if (!this.messageDbService) {
      // Use dynamic import for late initialization, avoids require-time errors.
      const { WhatsappMessageDbService } = await import('./whatsapp-message-db.service.js');
      const { TenantDatabaseService } = await import('../database/tenant-database.service.js');
      const { MasterDatabaseService } = await import('../database/master-database.service.js');
      const { LineMasterDatabaseService } = await import('../database/line-master-database.service.js');
      const masterDbService = new MasterDatabaseService();
      await masterDbService.onModuleInit();
      
      const lineMasterDbService = new LineMasterDatabaseService();
      await lineMasterDbService.onModuleInit();
      
      const tenantDbService = new TenantDatabaseService(masterDbService, lineMasterDbService);
      this.messageDbService = new WhatsappMessageDbService(masterDbService, tenantDbService);
    }
  }

  private setupHandlers() {
    // List available tools
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'send_whatsapp_message',
            description: 'Send a WhatsApp message to a phone number via Twilio',
            inputSchema: {
              type: 'object',
              properties: {
                to: {
                  type: 'string',
                  description: 'Phone number to send message to (e.g., "917418288117" or "+917418288117")',
                },
                message: {
                  type: 'string',
                  description: 'The message text to send',
                },
              },
              required: ['to', 'message'],
            },
          },
          {
            name: 'send_whatsapp_template',
            description: 'Send a WhatsApp template message with variables via Twilio',
            inputSchema: {
              type: 'object',
              properties: {
                to: {
                  type: 'string',
                  description: 'Phone number to send message to',
                },
                contentSid: {
                  type: 'string',
                  description: 'Twilio Content SID for the template',
                },
                contentVariables: {
                  type: 'object',
                  description: 'Variables to fill in the template (as JSON object or string)',
                },
              },
              required: ['to', 'contentSid'],
            },
          },
          {
            name: 'send_whatsapp_media',
            description: 'Send a WhatsApp message with media (image, video, audio, document) via Twilio',
            inputSchema: {
              type: 'object',
              properties: {
                to: {
                  type: 'string',
                  description: 'Phone number to send message to',
                },
                mediaUrl: {
                  type: 'string',
                  description: 'Public URL of the media file',
                },
                message: {
                  type: 'string',
                  description: 'Optional caption/text message (only works with images)',
                },
              },
              required: ['to', 'mediaUrl'],
            },
          },
          {
            name: 'get_whatsapp_conversations',
            description: 'Get all WhatsApp conversations with last message',
            inputSchema: {
              type: 'object',
              properties: {},
            },
          },
          {
            name: 'get_whatsapp_messages',
            description: 'Get all messages for a specific phone number',
            inputSchema: {
              type: 'object',
              properties: {
                phoneNumber: {
                  type: 'string',
                  description: 'Phone number to get messages for',
                },
              },
              required: ['phoneNumber'],
            },
          },
          {
            name: 'get_all_whatsapp_messages',
            description: 'Get all WhatsApp messages across all conversations',
            inputSchema: {
              type: 'object',
              properties: {},
            },
          },
          {
            name: 'start_interactive_query',
            description: 'Start an interactive query session when user sends "hi". Presents 3 options: Automation, Real Time (MCP), or Manual. If Real Time (MCP) is selected, asks structured questions.',
            inputSchema: {
              type: 'object',
              properties: {
                phoneNumber: {
                  type: 'string',
                  description: 'Phone number of the user',
                },
                message: {
                  type: 'string',
                  description: 'User message (should be "hi" or similar greeting)',
                },
              },
              required: ['phoneNumber', 'message'],
            },
          },
          {
            name: 'handle_query_response',
            description: 'Handle user response to query questions. Processes answers and moves to next question or completes the query.',
            inputSchema: {
              type: 'object',
              properties: {
                phoneNumber: {
                  type: 'string',
                  description: 'Phone number of the user',
                },
                response: {
                  type: 'string',
                  description: 'User response to the current question',
                },
              },
              required: ['phoneNumber', 'response'],
            },
          },
          {
            name: 'process_query_with_ai',
            description: 'Process collected query data using AI/internet search to get relevant information based on user responses.',
            inputSchema: {
              type: 'object',
              properties: {
                sessionId: {
                  type: 'string',
                  description: 'Query session ID',
                },
              },
              required: ['sessionId'],
            },
          },
          {
            name: 'get_query_status',
            description: 'Get the current status of an interactive query session',
            inputSchema: {
              type: 'object',
              properties: {
                phoneNumber: {
                  type: 'string',
                  description: 'Phone number of the user',
                },
              },
              required: ['phoneNumber'],
            },
          },
        ] as Tool[],
      };
    });

    // Handle tool calls
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'send_whatsapp_message': {
            const { to, message } = args as { to: string; message: string };
            const result = await this.whatsappService.sendMessage(to, message);
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    message: 'Message sent successfully',
                    messageSid: result.messageSid,
                  }, null, 2),
                },
              ],
            };
          }

          case 'send_whatsapp_template': {
            const { to, contentSid, contentVariables } = args as {
              to: string;
              contentSid: string;
              contentVariables?: string | Record<string, string>;
            };
            const result = await this.whatsappService.sendTemplateMessage(
              to,
              contentSid,
              contentVariables,
            );
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    message: 'Template message sent successfully',
                    messageSid: result.messageSid,
                  }, null, 2),
                },
              ],
            };
          }

          case 'send_whatsapp_media': {
            const { to, mediaUrl, message } = args as {
              to: string;
              mediaUrl: string;
              message?: string;
            };
            const result = await this.whatsappService.sendMediaMessage(
              to,
              mediaUrl,
              message,
            );
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    message: 'Media message sent successfully',
                    messageSid: result.messageSid,
                  }, null, 2),
                },
              ],
            };
          }

          case 'get_whatsapp_conversations': {
            // Lazy initialize message DB service if needed
            await this.ensureMessageDbService();

            const conversations = await this.messageDbService.getConversations();
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    conversations,
                    count: conversations.length,
                  }, null, 2),
                },
              ],
            };
          }

          case 'get_whatsapp_messages': {
            const { phoneNumber } = args as { phoneNumber: string };
            
            // Lazy initialize message DB service if needed
            await this.ensureMessageDbService();

            const messages = await this.messageDbService.getMessagesByPhoneNumber(phoneNumber);
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    phoneNumber,
                    messages,
                    count: messages.length,
                  }, null, 2),
                },
              ],
            };
          }

          case 'get_all_whatsapp_messages': {
            // Lazy initialize message DB service if needed
            await this.ensureMessageDbService();

            const messages = await this.messageDbService.getAllMessages();
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    messages,
                    count: messages.length,
                  }, null, 2),
                },
              ],
            };
          }

          case 'start_interactive_query': {
            const { phoneNumber, message } = args as {
              phoneNumber: string;
              message: string;
            };

            const normalizedMessage = message.toLowerCase().trim();
            
            // Check if user said "hi" or similar greeting
            if (!['hi', 'hello', 'hey', 'start', 'begin'].includes(normalizedMessage)) {
              return {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      success: false,
                      message: 'Please send "hi" to start the interactive query.',
                    }, null, 2),
                  },
                ],
              };
            }

            // Check if session already exists
            const existingSession = Array.from(this.querySessions.values()).find(
              (s) => s.phoneNumber === phoneNumber && s.status !== 'completed',
            );

            if (existingSession) {
              return {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      success: false,
                      message: 'You already have an active query session. Please complete it first.',
                      sessionId: existingSession.sessionId,
                      status: existingSession.status,
                    }, null, 2),
                  },
                ],
              };
            }

            // Create new session
            const sessionId = `query_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            const session: QuerySession = {
              sessionId,
              phoneNumber,
              status: 'waiting_for_mode',
              questions: [],
              currentQuestionIndex: 0,
              collectedData: {},
              createdAt: new Date(),
              updatedAt: new Date(),
            };

            this.querySessions.set(sessionId, session);

            // Send options message
            const optionsMessage = `👋 Hello! Welcome to our interactive query system.

Please choose an option:
1️⃣ *Automation* - Automated responses
2️⃣ *Real Time (MCP)* - Real-time AI-powered assistance
3️⃣ *Manual* - Human support

Reply with 1, 2, or 3 to continue.`;

            // Send message via WhatsApp
            await this.whatsappService.sendMessage(phoneNumber, optionsMessage);

            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    message: 'Interactive query session started',
                    sessionId,
                    status: 'waiting_for_mode',
                    optionsMessage,
                  }, null, 2),
                },
              ],
            };
          }

          case 'handle_query_response': {
            const { phoneNumber, response } = args as {
              phoneNumber: string;
              response: string;
            };

            // Find active session
            const session = Array.from(this.querySessions.values()).find(
              (s) => s.phoneNumber === phoneNumber && s.status !== 'completed',
            );

            if (!session) {
              return {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      success: false,
                      message: 'No active query session found. Please start with "hi".',
                    }, null, 2),
                  },
                ],
              };
            }

            const normalizedResponse = response.toLowerCase().trim();

            // Handle mode selection
            if (session.status === 'waiting_for_mode') {
              if (normalizedResponse === '1' || normalizedResponse.includes('automation')) {
                session.selectedMode = 'automation';
                session.status = 'completed';
                session.updatedAt = new Date();
                
                await this.whatsappService.sendMessage(
                  phoneNumber,
                  '✅ Automation mode selected. You will receive automated responses.',
                );

                return {
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        success: true,
                        message: 'Automation mode selected',
                        sessionId: session.sessionId,
                        mode: 'automation',
                      }, null, 2),
                    },
                  ],
                };
              } else if (normalizedResponse === '2' || normalizedResponse.includes('realtime') || normalizedResponse.includes('mcp')) {
                session.selectedMode = 'realtime';
                session.status = 'collecting_questions';
                session.updatedAt = new Date();

                // Define MCP questions
                session.questions = [
                  {
                    id: 'q1',
                    question: 'What is your name?',
                  },
                  {
                    id: 'q2',
                    question: 'What topic or subject are you interested in? (e.g., technology, health, finance)',
                  },
                  {
                    id: 'q3',
                    question: 'What specific information are you looking for? Please describe in detail.',
                  },
                  {
                    id: 'q4',
                    question: 'Do you need real-time information or general knowledge? (Reply: real-time or general)',
                  },
                ];

                // Send first question
                const firstQuestion = `🤖 *Real Time (MCP) Mode Selected*

I'll ask you a few questions to help me find the best information for you.

*Question 1 of ${session.questions.length}:*
${session.questions[0].question}`;

                await this.whatsappService.sendMessage(phoneNumber, firstQuestion);

                return {
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        success: true,
                        message: 'Real Time (MCP) mode selected, first question sent',
                        sessionId: session.sessionId,
                        mode: 'realtime',
                        currentQuestion: session.questions[0],
                        questionNumber: 1,
                        totalQuestions: session.questions.length,
                      }, null, 2),
                    },
                  ],
                };
              } else if (normalizedResponse === '3' || normalizedResponse.includes('manual')) {
                session.selectedMode = 'manual';
                session.status = 'completed';
                session.updatedAt = new Date();

                await this.whatsappService.sendMessage(
                  phoneNumber,
                  '✅ Manual mode selected. Our support team will assist you shortly.',
                );

                return {
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        success: true,
                        message: 'Manual mode selected',
                        sessionId: session.sessionId,
                        mode: 'manual',
                      }, null, 2),
                    },
                  ],
                };
              } else {
                await this.whatsappService.sendMessage(
                  phoneNumber,
                  '❌ Invalid option. Please reply with 1, 2, or 3.',
                );

                return {
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        success: false,
                        message: 'Invalid option selected',
                      }, null, 2),
                    },
                  ],
                };
              }
            }

            // Handle question answers (Real Time MCP mode)
            if (session.status === 'collecting_questions' && session.selectedMode === 'realtime') {
              const currentQuestion = session.questions[session.currentQuestionIndex];
              
              if (currentQuestion) {
                // Store answer
                currentQuestion.answer = response;
                session.collectedData[currentQuestion.id] = response;
                session.currentQuestionIndex++;
                session.updatedAt = new Date();

                // Check if more questions
                if (session.currentQuestionIndex < session.questions.length) {
                  const nextQuestion = session.questions[session.currentQuestionIndex];
                  const questionMessage = `✅ Thank you for your answer!

*Question ${session.currentQuestionIndex + 1} of ${session.questions.length}:*
${nextQuestion.question}`;

                  await this.whatsappService.sendMessage(phoneNumber, questionMessage);

                  return {
                    content: [
                      {
                        type: 'text',
                        text: JSON.stringify({
                          success: true,
                          message: 'Answer recorded, next question sent',
                          sessionId: session.sessionId,
                          currentQuestion: nextQuestion,
                          questionNumber: session.currentQuestionIndex + 1,
                          totalQuestions: session.questions.length,
                          collectedAnswers: session.collectedData,
                        }, null, 2),
                      },
                    ],
                  };
                } else {
                  // All questions answered, ready to process
                  session.status = 'processing';
                  session.updatedAt = new Date();

                  await this.whatsappService.sendMessage(
                    phoneNumber,
                    '✅ Thank you! I have all the information. Processing your query with AI...',
                  );

                  return {
                    content: [
                      {
                        type: 'text',
                        text: JSON.stringify({
                          success: true,
                          message: 'All questions answered, ready for AI processing',
                          sessionId: session.sessionId,
                          collectedData: session.collectedData,
                          status: 'processing',
                        }, null, 2),
                      },
                    ],
                  };
                }
              }
            }

            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: false,
                    message: 'Unexpected response state',
                    sessionStatus: session.status,
                  }, null, 2),
                },
              ],
            };
          }

          case 'process_query_with_ai': {
            const { sessionId } = args as { sessionId: string };

            const session = this.querySessions.get(sessionId);

            if (!session) {
              return {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      success: false,
                      message: 'Query session not found',
                    }, null, 2),
                  },
                ],
              };
            }

            if (session.status !== 'processing') {
              return {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      success: false,
                      message: 'Session is not ready for processing',
                      currentStatus: session.status,
                    }, null, 2),
                  },
                ],
              };
            }

            // Build query from collected data
            const query = `User: ${session.collectedData.q1 || 'Unknown'}
Topic: ${session.collectedData.q2 || 'Not specified'}
Query: ${session.collectedData.q3 || 'Not specified'}
Type: ${session.collectedData.q4 || 'general'}

Please provide comprehensive information about: ${session.collectedData.q3}`;

            // Simulate AI processing (in real implementation, call AI API)
            // For now, return structured response
            const aiResponse = `📊 *AI Analysis Results*

Based on your query, here's what I found:

*Name:* ${session.collectedData.q1 || 'Not provided'}
*Topic:* ${session.collectedData.q2 || 'Not specified'}
*Query:* ${session.collectedData.q3 || 'Not specified'}

*AI-Generated Information:*
I've analyzed your request about "${session.collectedData.q2 || 'the topic'}" and "${session.collectedData.q3 || 'your query'}". 

[In a real implementation, this would contain AI-generated content based on internet search and analysis of the user's query. You would integrate with OpenAI, Anthropic, or similar AI services, and optionally web search APIs like Google Search, SerpAPI, etc.]

*Next Steps:*
- Would you like more specific information?
- Do you have follow-up questions?
- Reply "new query" to start a new search.`;

            // Send AI response via WhatsApp
            await this.whatsappService.sendMessage(session.phoneNumber, aiResponse);

            // Mark session as completed
            session.status = 'completed';
            session.updatedAt = new Date();

            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    message: 'Query processed with AI',
                    sessionId,
                    aiResponse,
                    collectedData: session.collectedData,
                  }, null, 2),
                },
              ],
            };
          }

          case 'get_query_status': {
            const { phoneNumber } = args as { phoneNumber: string };

            const session = Array.from(this.querySessions.values()).find(
              (s) => s.phoneNumber === phoneNumber && s.status !== 'completed',
            );

            if (!session) {
              return {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      success: false,
                      message: 'No active query session found',
                    }, null, 2),
                  },
                ],
              };
            }

            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    success: true,
                    sessionId: session.sessionId,
                    status: session.status,
                    mode: session.selectedMode,
                    currentQuestionIndex: session.currentQuestionIndex,
                    totalQuestions: session.questions.length,
                    collectedData: session.collectedData,
                    createdAt: session.createdAt,
                    updatedAt: session.updatedAt,
                  }, null, 2),
                },
              ],
            };
          }

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error: any) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                success: false,
                error: error.message || 'Unknown error occurred',
                stack: error.stack,
              }, null, 2),
            },
          ],
          isError: true,
        };
      }
    });
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('WhatsApp MCP server running on stdio');
  }
}

