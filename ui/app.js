const API_BASE = 'http://localhost:3000';
const WS_BASE = 'ws://localhost:3000';

let currentPhoneNumber = null;
let refreshInterval = null;
let allConversations = []; // Store all conversations for search
let socket = null; // WebSocket connection

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    loadConversations();
    setupEventListeners();
    connectWebSocket();
    startAutoRefresh();
    setupKeyboardShortcuts();
    showKeyboardHints();
    initializeEmojiPicker();
});

// WebSocket connection
function connectWebSocket() {
    try {
        // Use Socket.IO client library (loaded from CDN in HTML)
        const wsUrl = API_BASE.replace('http://', 'http://').replace('https://', 'https://');
        socket = io(`${wsUrl}/whatsapp`, {
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionAttempts: 5,
        });

        socket.on('connect', () => {
            console.log('✅ WebSocket connected');
            showToast('Connected to real-time updates', 'success');
            
            // Restart auto-refresh to disable polling when WebSocket is connected
            startAutoRefresh();
            
            // Subscribe to current conversation if one is selected
            if (currentPhoneNumber) {
                socket.emit('subscribeConversation', { phoneNumber: currentPhoneNumber });
            }
        });

        socket.on('disconnect', () => {
            console.log('❌ WebSocket disconnected');
            showToast('Disconnected from real-time updates', 'warning');
        });

        socket.on('connected', (data) => {
            console.log('WebSocket connected:', data);
        });

        socket.on('newMessage', (data) => {
            console.log('📩 New message received via WebSocket:', data);
            const { phoneNumber, message } = data;
            
            // If this is the current conversation, add the message immediately
            if (currentPhoneNumber === phoneNumber) {
                console.log('✅ Adding message to current conversation UI');
                addMessageToUI(message);
            } else {
                console.log(`ℹ️  Message for different conversation (current: ${currentPhoneNumber}, message: ${phoneNumber})`);
            }
            
            // Refresh conversations list to update last message
            loadConversations();
        });

        socket.on('conversationUpdate', (data) => {
            console.log('💬 Conversation updated via WebSocket:', data);
            // Refresh conversations list
            loadConversations();
            
            // If this is the current conversation, check for new messages incrementally
            // Don't do full reload to avoid flickering
            if (currentPhoneNumber && data.phoneNumber) {
                // Normalize phone numbers for comparison
                const currentNormalized = currentPhoneNumber.replace(/^whatsapp:/i, '').replace(/^\+/, '').replace(/\D/g, '');
                const updateNormalized = data.phoneNumber.replace(/^whatsapp:/i, '').replace(/^\+/, '').replace(/\D/g, '');
                
                if (currentNormalized === updateNormalized || currentPhoneNumber === data.phoneNumber) {
                    console.log('✅ Checking for new messages in current conversation (incremental)');
                    // Use incremental update (forceFullReload = false)
                    loadMessages(currentPhoneNumber, false);
                }
            }
        });

        socket.on('newConversation', (data) => {
            console.log('🆕 New conversation via WebSocket:', data);
            // Refresh conversations list
            loadConversations();
            
            // If it's a product update, reload products if modal is open
            if (data.type === 'product_created' || data.type === 'product_updated') {
                const productsModal = document.getElementById('productsModal');
                if (productsModal && productsModal.style.display === 'block') {
                    console.log('🔄 Reloading products after update');
                    loadProducts();
                }
            }
        });

        socket.on('error', (error) => {
            console.error('WebSocket error:', error);
        });
    } catch (error) {
        console.error('Failed to connect WebSocket:', error);
        // Fallback to polling only
    }
}

function addMessageToUI(message) {
    const messagesList = document.getElementById('messagesList');
    if (!messagesList) {
        console.warn('⚠️  Messages list element not found');
        return;
    }
    
    // Check if message already exists to avoid duplicates
    const existingMessage = messagesList.querySelector(`[data-message-id="${message.id}"]`);
    if (existingMessage) {
        console.log(`ℹ️  Message ${message.id} already exists in UI, skipping`);
        return;
    }
    
    const time = formatTime(message.timestamp);
    const date = formatDate(message.timestamp);
    const direction = message.direction;
    const attachmentsHtml = renderAttachments(message.attachments || []);
    
    const messageHtml = `
        <div class="message ${direction} animate-in" data-message-id="${message.id}">
            <div class="message-bubble">
                ${message.message ? `<div class="message-text">${escapeHtml(message.message)}</div>` : ''}
                ${attachmentsHtml}
                <div class="message-meta">
                    <span class="message-direction">${direction === 'incoming' ? '📩 Incoming' : '📤 Outgoing'}</span>
                    <span>${date} ${time}</span>
                    ${message.status ? `<span>• ${message.status}</span>` : ''}
                </div>
            </div>
        </div>
    `;
    
    messagesList.insertAdjacentHTML('beforeend', messageHtml);
    console.log(`✅ Message added to UI: ${message.id} (${direction})`);
    
    // Scroll to bottom
    setTimeout(() => {
        messagesList.scrollTop = messagesList.scrollHeight;
    }, 100);
}

function setupEventListeners() {
    // QR Code button in header
    document.getElementById('qrCodeBtn').addEventListener('click', () => {
        showQrCodeModal();
    });
    
    // Close QR Code modal button
    document.getElementById('closeQrCodeModal').addEventListener('click', () => {
        hideQrCodeModal();
    });
    
    // New Message button in header
    document.getElementById('newMessageBtn').addEventListener('click', () => {
        document.getElementById('newMessageModal').style.display = 'block';
        // Reset form
        document.getElementById('newMessagePhoneInput').value = '+917418288117';
        document.getElementById('newMessageTextInput').value = '';
    });
    
    // Close modal buttons
    document.getElementById('closeNewMessageModal').addEventListener('click', () => {
        document.getElementById('newMessageModal').style.display = 'none';
    });
    
    document.getElementById('newMessageForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleNewMessageForm();
    });
    
    window.addEventListener('click', (e) => {
        const newMessageModal = document.getElementById('newMessageModal');
        if (newMessageModal && (e.target.id === 'newMessageModal' || e.target.classList.contains('modal-backdrop'))) {
            newMessageModal.style.display = 'none';
        }
        
        const qrCodeModal = document.getElementById('qrCodeModal');
        if (qrCodeModal && (e.target.id === 'qrCodeModal' || e.target.classList.contains('modal-backdrop'))) {
            hideQrCodeModal();
        }
        
        const imageModal = document.getElementById('imageModal');
        if (imageModal && (e.target.id === 'imageModal' || e.target.classList.contains('image-modal-backdrop'))) {
            closeImageModal();
        }
        
        const productsModal = document.getElementById('productsModal');
        if (productsModal && (e.target.id === 'productsModal' || e.target.classList.contains('modal-backdrop'))) {
            hideProductsModal();
        }
        
        const productFormModal = document.getElementById('productFormModal');
        if (productFormModal && (e.target.id === 'productFormModal' || e.target.classList.contains('modal-backdrop'))) {
            hideProductFormModal();
        }
    });
    
    // Products button
    document.getElementById('productsBtn').addEventListener('click', () => {
        showProductsModal();
    });
    
    // Close Products modal button
    document.getElementById('closeProductsModal').addEventListener('click', () => {
        hideProductsModal();
    });
    
    // Add Product button
    document.getElementById('addProductBtn').addEventListener('click', () => {
        showProductFormModal();
    });
    
    // Close Product Form modal buttons
    document.getElementById('closeProductFormModal').addEventListener('click', () => {
        hideProductFormModal();
    });
    
    document.getElementById('cancelProductBtn').addEventListener('click', () => {
        hideProductFormModal();
    });
    
    // Product Form submit
    document.getElementById('productForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleProductFormSubmit();
    });
    
    // Clear conversation button
    document.getElementById('clearConversationBtn').addEventListener('click', async () => {
        if (!currentPhoneNumber) return;
        if (confirm(`Are you sure you want to clear all messages for ${currentPhoneNumber}?`)) {
            await clearConversation(currentPhoneNumber);
        }
    });
    
    // Delete conversation button
    document.getElementById('deleteConversationBtn').addEventListener('click', async () => {
        if (!currentPhoneNumber) return;
        if (confirm(`Are you sure you want to DELETE ${currentPhoneNumber}?\n\nThis will:\n- Delete all messages\n- Mark the number as deleted\n- Old conversation will not appear if the same number is used again\n\nThis action cannot be undone!`)) {
            await deleteConversation(currentPhoneNumber);
        }
    });
    
    // Image modal close button
    const imageModalClose = document.querySelector('.image-modal-close');
    if (imageModalClose) {
        imageModalClose.addEventListener('click', (e) => {
            e.stopPropagation();
            closeImageModal();
        });
    }
    
    // Close image modal on Escape key
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeImageModal();
        }
    });
    
    document.getElementById('clearBtn').addEventListener('click', clearAllMessages);
    document.getElementById('sendBtn').addEventListener('click', sendMessageFromInput);
    document.getElementById('sendNewMessageBtn').addEventListener('click', sendNewMessage);
    
    // File upload handling
    document.getElementById('fileInput').addEventListener('change', handleFileSelect);
    
    // Search functionality
    const searchInput = document.getElementById('conversationSearch');
    if (searchInput) {
        searchInput.addEventListener('input', debounce(handleSearch, 300));
    }
    
    // Enter key support for message inputs
    document.getElementById('messageInput').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            sendMessageFromInput();
        }
    });

    document.getElementById('defaultMessageInput').addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendNewMessage();
        }
    });
}

let lastConversationCount = 0;
let existingConversationPhones = new Set();
let lastConversationData = new Map(); // Store last message data to detect changes

async function loadConversations() {
    try {
        const response = await fetch(`${API_BASE}/whatsapp/conversations`);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const conversations = await response.json();
        
        // Store all conversations for search
        allConversations = conversations || [];
        
        const listContainer = document.getElementById('conversationsList');
        const searchInput = document.getElementById('conversationSearch');
        const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : '';
        
        // Filter conversations if search term exists
        const filteredConversations = searchTerm 
            ? conversations.filter(conv => 
                conv.phoneNumber.toLowerCase().includes(searchTerm) ||
                (conv.lastMessage && conv.lastMessage.message.toLowerCase().includes(searchTerm))
            )
            : conversations;
        
        if (!filteredConversations || filteredConversations.length === 0) {
            if (searchTerm) {
                listContainer.innerHTML = `
                    <div class="empty-state">
                        <div class="empty-state-icon">🔍</div>
                        <p>No conversations found</p>
                        <p class="empty-state-hint">Try a different search term</p>
                    </div>
                `;
            } else {
                listContainer.innerHTML = `
                    <div class="empty-state">
                        <div class="empty-state-icon">💬</div>
                        <p>No conversations yet</p>
                        <p class="empty-state-hint">Start a new conversation to begin</p>
                    </div>
                `;
            }
            lastConversationCount = 0;
            existingConversationPhones.clear();
            lastConversationData.clear();
            return;
        }

        // Check if we need to update by comparing data
        const currentPhones = new Set(filteredConversations.map(c => c.phoneNumber));
        let hasChanges = false;
        
        // Check if count changed
        if (filteredConversations.length !== lastConversationCount) {
            hasChanges = true;
        }
        
        // Check if there are new conversations
        const newPhones = [...currentPhones].filter(phone => !existingConversationPhones.has(phone));
        if (newPhones.length > 0) {
            hasChanges = true;
        }
        
        // Check if last message content changed for existing conversations
        if (!hasChanges) {
            for (const conv of filteredConversations) {
                const lastData = lastConversationData.get(conv.phoneNumber);
                const currentLastMessage = conv.lastMessage;
                
                if (!lastData) {
                    // New conversation
                    hasChanges = true;
                    break;
                }
                
                // Compare message ID, content, and timestamp
                if (lastData.messageId !== currentLastMessage.id ||
                    lastData.message !== currentLastMessage.message ||
                    lastData.timestamp !== currentLastMessage.timestamp ||
                    lastData.messageCount !== conv.messageCount) {
                    hasChanges = true;
                    break;
                }
            }
        }
        
        // Only re-render if there are actual changes
        if (hasChanges) {
            listContainer.innerHTML = filteredConversations.map((conv, index) => {
                const lastMessage = conv.lastMessage;
                const time = formatTime(lastMessage.timestamp);
                const date = formatDate(lastMessage.timestamp);
                
                // Build preview text with attachment indicators
                let preview = '';
                if (lastMessage.attachments && lastMessage.attachments.length > 0) {
                    const attachments = lastMessage.attachments;
                    const imageCount = attachments.filter(att => 
                        (att.mediaType === 'image' || att.mediaType === 'sticker') || 
                        (att.contentType && att.contentType.startsWith('image/'))
                    ).length;
                    const videoCount = attachments.filter(att => 
                        att.mediaType === 'video' || (att.contentType && att.contentType.startsWith('video/'))
                    ).length;
                    const audioCount = attachments.filter(att => 
                        att.mediaType === 'audio' || (att.contentType && att.contentType.startsWith('audio/'))
                    ).length;
                    const docCount = attachments.length - imageCount - videoCount - audioCount;
                    
                    const parts = [];
                    if (imageCount > 0) {
                        const stickerCount = attachments.filter(att => att.mediaType === 'sticker').length;
                        const regularImages = imageCount - stickerCount;
                        if (stickerCount > 0) parts.push(`🎨 ${stickerCount} sticker${stickerCount > 1 ? 's' : ''}`);
                        if (regularImages > 0) parts.push(`📷 ${regularImages} image${regularImages > 1 ? 's' : ''}`);
                    }
                    if (videoCount > 0) parts.push(`🎥 ${videoCount} video${videoCount > 1 ? 's' : ''}`);
                    if (audioCount > 0) parts.push(`🎵 ${audioCount} audio${audioCount > 1 ? 's' : ''}`);
                    if (docCount > 0) parts.push(`📎 ${docCount} document${docCount > 1 ? 's' : ''}`);
                    
                    preview = parts.join(', ');
                    if (lastMessage.message && !lastMessage.message.startsWith('📎')) {
                        preview = lastMessage.message.substring(0, 30) + (lastMessage.message.length > 30 ? '...' : '') + ' • ' + preview;
                    }
                } else {
                    preview = lastMessage.message.length > 50 
                        ? lastMessage.message.substring(0, 50) + '...' 
                        : lastMessage.message;
                }
                
                // Escape phone number for onclick
                const escapedPhone = conv.phoneNumber.replace(/'/g, "\\'");
                
                // Only animate if it's a new conversation
                const isNew = !existingConversationPhones.has(conv.phoneNumber);
                const animationClass = isNew ? 'animate-in' : '';
                
                return `
                    <div class="conversation-item ${conv.phoneNumber === currentPhoneNumber ? 'active' : ''} ${animationClass}" 
                         onclick="selectConversation('${escapedPhone}')"
                         data-phone="${conv.phoneNumber}">
                        <div class="conversation-phone">${formatPhoneNumber(conv.phoneNumber)}</div>
                        <div class="conversation-preview">${escapeHtml(preview)}</div>
                        <div class="conversation-meta">
                            <span>${conv.messageCount} messages</span>
                            <span>${date} ${time}</span>
                        </div>
                    </div>
                `;
            }).join('');
            
            // Update tracking data
            lastConversationCount = filteredConversations.length;
            existingConversationPhones = currentPhones;
            
            // Update last conversation data map
            lastConversationData.clear();
            filteredConversations.forEach(conv => {
                lastConversationData.set(conv.phoneNumber, {
                    messageId: conv.lastMessage.id,
                    message: conv.lastMessage.message,
                    timestamp: conv.lastMessage.timestamp,
                    messageCount: conv.messageCount
                });
            });
        } else {
            // Just update active state without re-rendering
            document.querySelectorAll('.conversation-item').forEach(item => {
                const phone = item.getAttribute('data-phone');
                if (phone === currentPhoneNumber) {
                    item.classList.add('active');
                } else {
                    item.classList.remove('active');
                }
            });
        }
        
        updateStatus('success');
    } catch (error) {
        console.error('Error loading conversations:', error);
        updateStatus('error');
        hideLoading('conversations');
        const listContainer = document.getElementById('conversationsList');
        listContainer.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">⚠️</div>
                <p>Error loading conversations</p>
                <p class="empty-state-hint">Please try again</p>
            </div>
        `;
        showToast('error', 'Error', 'Failed to load conversations. Please refresh the page.');
    }
}

async function selectConversation(phoneNumber) {
    // Reset message tracking when switching conversations
    if (currentPhoneNumber !== phoneNumber) {
        lastMessageCount = 0;
        lastMessageIds.clear();
        
        // Unsubscribe from previous conversation
        if (socket && currentPhoneNumber) {
            socket.emit('unsubscribeConversation', { phoneNumber: currentPhoneNumber });
        }
    }
    
    currentPhoneNumber = phoneNumber;
    loadConversations(); // Refresh to update active state
    // Force full reload when switching conversations
    await loadMessages(phoneNumber, true);
    
    // Subscribe to new conversation via WebSocket
    if (socket && socket.connected) {
        socket.emit('subscribeConversation', { phoneNumber: phoneNumber });
    }
    
    // Update the default phone input to match selected conversation
    document.getElementById('defaultPhoneInput').value = phoneNumber;
    
    document.getElementById('noSelection').style.display = 'none';
    document.getElementById('messagesContainer').style.display = 'flex';
    document.getElementById('currentPhoneNumber').textContent = formatPhoneNumber(phoneNumber);
}

let lastMessageCount = 0;
let lastMessageIds = new Set();

async function loadMessages(phoneNumber, forceFullReload = false) {
    try {
        // Remove + sign for URL encoding, it will be decoded on server
        const encodedPhone = encodeURIComponent(phoneNumber);
        const response = await fetch(`${API_BASE}/whatsapp/messages/${encodedPhone}`);
        const messages = await response.json();
        
        const messagesList = document.getElementById('messagesList');
        
        if (messages.length === 0) {
            messagesList.innerHTML = '<div class="empty-state">No messages yet</div>';
            lastMessageCount = 0;
            lastMessageIds.clear();
            return;
        }

        // Check if we have new messages
        const currentMessageIds = new Set(messages.map(m => m.id));
        const existingMessages = messagesList.querySelectorAll('.message');
        const existingIds = new Set(Array.from(existingMessages).map(el => el.getAttribute('data-message-id')));
        
        // If first load, switching conversations, or force reload, render all messages
        if (forceFullReload || lastMessageCount === 0 || existingIds.size === 0) {
            messagesList.innerHTML = messages.map((msg, index) => {
                const time = formatTime(msg.timestamp);
                const date = formatDate(msg.timestamp);
                const direction = msg.direction;
                const attachmentsHtml = renderAttachments(msg.attachments);
                
                return `
                    <div class="message ${direction} animate-in" data-message-id="${msg.id}">
                        <div class="message-bubble">
                            ${msg.message ? `<div class="message-text">${escapeHtml(msg.message)}</div>` : ''}
                            ${attachmentsHtml}
                            <div class="message-meta">
                                <span class="message-direction">${direction === 'incoming' ? '📩 Incoming' : '📤 Outgoing'}</span>
                                <span>${date} ${time}</span>
                                ${msg.status ? `<span>• ${msg.status}</span>` : ''}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
            
            lastMessageCount = messages.length;
            lastMessageIds = currentMessageIds;
            
            setTimeout(() => {
                messagesList.scrollTop = messagesList.scrollHeight;
            }, 100);
        } else {
            // Only add new messages that don't exist (incremental update - no flickering)
            const newMessages = messages.filter(msg => !existingIds.has(msg.id));
            
            if (newMessages.length > 0) {
                // Preserve scroll position
                const wasScrolledToBottom = messagesList.scrollHeight - messagesList.scrollTop <= messagesList.clientHeight + 100;
                
                const newMessagesHTML = newMessages.map((msg, index) => {
                    const time = formatTime(msg.timestamp);
                    const date = formatDate(msg.timestamp);
                    const direction = msg.direction;
                    const attachmentsHtml = renderAttachments(msg.attachments);
                    
                    return `
                        <div class="message ${direction} animate-in" data-message-id="${msg.id}">
                            <div class="message-bubble">
                                ${msg.message ? `<div class="message-text">${escapeHtml(msg.message)}</div>` : ''}
                                ${attachmentsHtml}
                                <div class="message-meta">
                                    <span class="message-direction">${direction === 'incoming' ? '📩 Incoming' : '📤 Outgoing'}</span>
                                    <span>${date} ${time}</span>
                                    ${msg.status ? `<span>• ${msg.status}</span>` : ''}
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');
                
                messagesList.insertAdjacentHTML('beforeend', newMessagesHTML);
                
                // Update tracking
                lastMessageCount = messages.length;
                lastMessageIds = currentMessageIds;
                
                // Only auto-scroll if user was at bottom
                if (wasScrolledToBottom) {
                    setTimeout(() => {
                        messagesList.scrollTop = messagesList.scrollHeight;
                    }, 100);
                }
            }
        }
    } catch (error) {
        console.error('Error loading messages:', error);
    }
}

async function sendMessageFromInput() {
    const input = document.getElementById('messageInput');
    const message = input.value.trim();
    
    if (!message && !selectedFile) {
        alert('Please enter a message or select a file');
        return;
    }
    
    if (!currentPhoneNumber) {
        // If no conversation selected, use the phone from the form
        const phoneNumber = document.getElementById('defaultPhoneInput').value.trim();
        if (!phoneNumber) {
            alert('Please enter a phone number or select a conversation');
            return;
        }
        if (selectedFile) {
            await uploadAndSendFile(phoneNumber, message);
        } else {
            await sendMessage(phoneNumber, message);
        }
        input.value = '';
        // Switch to that conversation
        await selectConversation(phoneNumber);
        return;
    }

    if (selectedFile) {
        await uploadAndSendFile(currentPhoneNumber, message);
    } else {
        await sendMessage(currentPhoneNumber, message);
    }
    input.value = '';
}

async function sendNewMessage() {
    const phoneNumber = document.getElementById('defaultPhoneInput').value.trim();
    const message = document.getElementById('defaultMessageInput').value.trim();

    if (!phoneNumber) {
        alert('Please enter a phone number');
        return;
    }

    if (!message) {
        alert('Please enter a message');
        return;
    }

    await sendMessage(phoneNumber, message);
    document.getElementById('defaultMessageInput').value = '';
    
    // Auto-select the conversation after sending
    await selectConversation(phoneNumber);
    loadConversations();
}

async function handleNewMessageForm() {
    const phoneNumber = document.getElementById('newMessagePhoneInput').value.trim();
    const message = document.getElementById('newMessageTextInput').value.trim();

    if (!phoneNumber) {
        alert('Please enter a phone number');
        return;
    }

    if (!message) {
        alert('Please enter a message');
        return;
    }

    await sendMessage(phoneNumber, message);
    
    // Close modal and reset form
    document.getElementById('newMessageModal').style.display = 'none';
    document.getElementById('newMessageForm').reset();
    document.getElementById('newMessagePhoneInput').value = '+917418288117';
    
    // Switch to that conversation
    await selectConversation(phoneNumber);
    loadConversations();
}

async function sendMessage(phoneNumber, message) {
    try {
        updateStatus('sending');
        showToast('info', 'Sending', 'Sending your message...', 2000);
        
        const response = await fetch(`${API_BASE}/whatsapp/send`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                to: phoneNumber,
                message: message,
            }),
        });

        const result = await response.json();
        
        if (response.ok) {
            updateStatus('success');
            showToast('success', 'Sent', 'Message sent successfully!');
            
            // If sending to current conversation, check for new messages incrementally
            // WebSocket will handle the update, but this is a fallback
            if (phoneNumber === currentPhoneNumber) {
                // Use incremental update to avoid flickering
                await loadMessages(phoneNumber, false);
            } else {
                // If sending to different number, switch to that conversation
                await selectConversation(phoneNumber);
            }
            
            // Always reload conversations list to update last message
            loadConversations();
        } else {
            updateStatus('error');
            
            // Check for specific Twilio errors and provide helpful messages
            let errorMessage = result.message || 'Failed to send message';
            
            if (errorMessage.includes('exceeded') && errorMessage.includes('daily messages limit')) {
                errorMessage = 'Twilio Daily Limit Reached\n\n' +
                    'You\'ve exceeded the 50 messages/day limit for Twilio Sandbox.\n\n' +
                    'Solutions:\n' +
                    '1. Wait 24 hours for the limit to reset\n' +
                    '2. Upgrade to a paid Twilio account (unlimited messages)\n' +
                    '3. Use a different Twilio account\n\n' +
                    'The limit resets at midnight Pacific Time.';
            } else if (errorMessage.includes('Account') && errorMessage.includes('exceeded')) {
                errorMessage = 'Twilio Account Limit Reached\n\n' +
                    'Your Twilio account has reached its message limit.\n\n' +
                    'Please upgrade your Twilio account or wait for the limit to reset.';
            }
            
            showToast('error', 'Send Failed', errorMessage, 8000);
        }
    } catch (error) {
        updateStatus('error');
        console.error('Error sending message:', error);
        showToast('error', 'Connection Error', 'Failed to send message. Make sure the server is running.');
    }
}

async function clearAllMessages() {
    let clearType = null;
    
    if (currentPhoneNumber) {
        // Ask what to clear
        const choice = confirm(
            'Click OK to clear current conversation only, or Cancel to clear ALL conversations.\n\n' +
            'OK = Clear current conversation\n' +
            'Cancel = Clear ALL conversations'
        );
        
        if (choice) {
            // Clear current conversation
            clearType = 'conversation';
        } else {
            // Clear all
            if (!confirm('Are you sure you want to clear ALL conversations? This cannot be undone.')) {
                return;
            }
            clearType = 'all';
        }
    } else {
        // No conversation selected, only option is to clear all
        if (!confirm('Are you sure you want to clear all messages? This cannot be undone.')) {
            return;
        }
        clearType = 'all';
    }

    try {
        updateStatus('sending');
        let response;
        
        if (clearType === 'conversation') {
            // Clear current conversation
            const encodedPhone = encodeURIComponent(currentPhoneNumber);
            response = await fetch(`${API_BASE}/whatsapp/messages/${encodedPhone}`, {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json',
                },
            });
        } else {
            // Clear all messages
            response = await fetch(`${API_BASE}/whatsapp/messages`, {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json',
                },
            });
        }

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const result = await response.json();
        
        if (clearType === 'conversation') {
            // Clear current conversation UI
            document.getElementById('messagesList').innerHTML = '<div class="empty-state">No messages yet</div>';
            // Reload conversations to update the list
            await loadConversations();
        } else {
            // Clear all - reset UI
            currentPhoneNumber = null;
            document.getElementById('noSelection').style.display = 'flex';
            document.getElementById('messagesContainer').style.display = 'none';
            document.getElementById('messagesList').innerHTML = '';
            // Reload conversations (will show empty state)
            await loadConversations();
        }
        
        updateStatus('success');
    } catch (error) {
        console.error('Error clearing messages:', error);
        updateStatus('error');
        showToast('error', 'Error', 'Failed to clear messages. Please try again.');
    }
}

function startAutoRefresh() {
    // Clear any existing interval first
    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
    }
    
    // Only use auto-refresh as fallback if WebSocket is not connected
    // WebSocket handles real-time updates, so polling is redundant when connected
    refreshInterval = setInterval(() => {
        // Skip ALL refresh if WebSocket is connected (real-time updates handle everything)
        if (socket && socket.connected) {
            // WebSocket handles all updates, no need to poll
            return;
        }
        
        // Fallback: Only refresh if WebSocket is disconnected
        if (currentPhoneNumber) {
            loadMessages(currentPhoneNumber, false);
        }
        // Only refresh conversations if not actively searching
        const searchInput = document.getElementById('conversationSearch');
        const isSearching = searchInput && searchInput.value.trim().length > 0;
        if (!isSearching) {
            loadConversations();
        }
    }, 30000); // Refresh every 30 seconds (reduced frequency, only as fallback)
}

function formatTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', { 
        hour: '2-digit', 
        minute: '2-digit',
        hour12: true 
    });
}

function formatDate(timestamp) {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === today.toDateString()) {
        return 'Today';
    } else if (date.toDateString() === yesterday.toDateString()) {
        return 'Yesterday';
    } else {
        return date.toLocaleDateString('en-US', { 
            month: 'short', 
            day: 'numeric',
            year: date.getFullYear() !== today.getFullYear() ? 'numeric' : undefined
        });
    }
}

function formatPhoneNumber(phone) {
    if (!phone) return 'Unknown';
    // Remove whatsapp: prefix if present
    let cleaned = phone.replace(/^whatsapp:/i, '');
    // Ensure it starts with +
    if (!cleaned.startsWith('+')) {
        cleaned = '+' + cleaned;
    }
    // Format: +91 74182 88117 (for Indian numbers)
    if (cleaned.startsWith('+91') && cleaned.length === 13) {
        return cleaned.substring(0, 3) + ' ' + cleaned.substring(3, 8) + ' ' + cleaned.substring(8);
    }
    // Format: +1 (415) 523-8886 (for US numbers)
    if (cleaned.startsWith('+1') && cleaned.length === 12) {
        return cleaned.substring(0, 2) + ' (' + cleaned.substring(2, 5) + ') ' + cleaned.substring(5, 8) + '-' + cleaned.substring(8);
    }
    return cleaned;
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function isImage(contentType, mediaType) {
    return (contentType && contentType.startsWith('image/')) || mediaType === 'image' || mediaType === 'sticker';
}

function isVideo(contentType, mediaType) {
    return (contentType && contentType.startsWith('video/')) || mediaType === 'video';
}

function isAudio(contentType, mediaType) {
    return (contentType && contentType.startsWith('audio/')) || mediaType === 'audio';
}

function isSticker(mediaType) {
    return mediaType === 'sticker';
}

function getFileIcon(contentType, mediaType) {
    if (mediaType === 'sticker') return '🎨';
    if (mediaType === 'audio') return '🎵';
    if (mediaType === 'video') return '🎥';
    if (contentType.includes('pdf')) return '📄';
    if (contentType.includes('word') || contentType.includes('document')) return '📝';
    if (contentType.includes('excel') || contentType.includes('spreadsheet')) return '📊';
    if (contentType.includes('powerpoint') || contentType.includes('presentation')) return '📊';
    if (contentType.includes('zip') || contentType.includes('archive')) return '📦';
    if (contentType.includes('video')) return '🎥';
    if (contentType.includes('audio')) return '🎵';
    return '📎';
}

function renderAttachments(attachments) {
    if (!attachments || attachments.length === 0) return '';
    
    return `
        <div class="message-attachments">
            ${attachments.map(att => {
                const mediaType = att.mediaType || 'document';
                // Ensure URL is properly formatted
                let url = att.url;
                if (!url) {
                    console.error('Attachment missing URL:', att);
                    return '';
                }
                
                // If URL doesn't start with http/https, prepend API_BASE
                if (!url.startsWith('http://') && !url.startsWith('https://')) {
                    url = url.startsWith('/') ? `${API_BASE}${url}` : `${API_BASE}/${url}`;
                }
                
                // Log for debugging
                console.log('Rendering attachment:', { url, mediaType, contentType: att.contentType, filename: att.filename });
                
                if (isSticker(mediaType)) {
                    return `
                        <div class="message-attachment message-attachment-sticker">
                            <img 
                                src="${escapeHtml(url)}" 
                                alt="${escapeHtml(att.filename || 'Sticker')}" 
                                class="message-attachment-sticker-image"
                                onclick="openImageModal('${escapeHtml(url)}')"
                                loading="lazy"
                                onerror="console.error('Failed to load sticker:', '${escapeHtml(url)}'); this.onerror=null; this.src='data:image/svg+xml,%3Csvg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'200\\' height=\\'200\\'%3E%3Crect fill=\\'%23ddd\\' width=\\'200\\' height=\\'200\\'/%3E%3Ctext fill=\\'%23999\\' font-family=\\'sans-serif\\' font-size=\\'14\\' x=\\'50%25\\' y=\\'50%25\\' text-anchor=\\'middle\\' dy=\\'.3em\\'%3EImage not available%3C/text%3E%3C/svg%3E';"
                            />
                            <div class="message-attachment-label">🎨 Sticker</div>
                        </div>
                    `;
                } else if (isImage(att.contentType, mediaType)) {
                    return `
                        <div class="message-attachment">
                            <img 
                                src="${escapeHtml(url)}" 
                                alt="${escapeHtml(att.filename || 'Image')}" 
                                class="message-attachment-image"
                                onclick="openImageModal('${escapeHtml(url)}')"
                                loading="lazy"
                                onerror="console.error('Failed to load image:', '${escapeHtml(url)}'); this.onerror=null; this.src='data:image/svg+xml,%3Csvg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'200\\' height=\\'200\\'%3E%3Crect fill=\\'%23ddd\\' width=\\'200\\' height=\\'200\\'/%3E%3Ctext fill=\\'%23999\\' font-family=\\'sans-serif\\' font-size=\\'14\\' x=\\'50%25\\' y=\\'50%25\\' text-anchor=\\'middle\\' dy=\\'.3em\\'%3EImage not available%3C/text%3E%3C/svg%3E';"
                            />
                        </div>
                    `;
                } else if (isVideo(att.contentType, mediaType)) {
                    return `
                        <div class="message-attachment message-attachment-video">
                            <video 
                                src="${escapeHtml(url)}" 
                                controls 
                                class="message-attachment-video-player"
                                preload="metadata"
                            >
                                Your browser does not support the video tag.
                            </video>
                            <div class="message-attachment-label">🎥 ${escapeHtml(att.filename || 'Video')}</div>
                        </div>
                    `;
                } else if (isAudio(att.contentType, mediaType)) {
                    return `
                        <div class="message-attachment message-attachment-audio">
                            <div class="message-attachment-audio-header">
                                <span class="message-attachment-icon">${getFileIcon(att.contentType, mediaType)}</span>
                                <div class="message-attachment-info">
                                    <div class="message-attachment-filename">${escapeHtml(att.filename || 'Audio Recording')}</div>
                                    <div class="message-attachment-size">${escapeHtml(att.contentType)}</div>
                                </div>
                            </div>
                            <audio 
                                src="${escapeHtml(url)}" 
                                controls 
                                class="message-attachment-audio-player"
                                preload="metadata"
                            >
                                Your browser does not support the audio tag.
                            </audio>
                        </div>
                    `;
                } else {
                    return `
                        <a href="${escapeHtml(url)}" target="_blank" class="message-attachment message-attachment-document">
                            <span class="message-attachment-icon">${getFileIcon(att.contentType, mediaType)}</span>
                            <div class="message-attachment-info">
                                <div class="message-attachment-filename">${escapeHtml(att.filename || 'Document')}</div>
                                <div class="message-attachment-size">${escapeHtml(att.contentType)}</div>
                            </div>
                            <span class="message-attachment-download">⬇️</span>
                        </a>
                    `;
                }
            }).join('')}
        </div>
    `;
}

function openImageModal(imageUrl) {
    const modal = document.getElementById('imageModal');
    const img = document.getElementById('imageModalContent');
    img.src = imageUrl;
    modal.classList.add('active');
}

function closeImageModal() {
    const modal = document.getElementById('imageModal');
    modal.classList.remove('active');
}

// Make functions available globally
window.openImageModal = openImageModal;
window.closeImageModal = closeImageModal;

function updateStatus(status) {
    const statusEl = document.getElementById('status');
    if (!statusEl) return;
    
    const statusDot = statusEl.querySelector('.status-dot');
    if (!statusDot) return;
    
    switch(status) {
        case 'sending':
            statusDot.style.background = '#fbbf24';
            break;
        case 'success':
            statusDot.style.background = '#4ade80';
            break;
        case 'error':
            statusDot.style.background = '#ef4444';
            break;
        default:
            statusDot.style.background = '#4ade80';
    }
}

// File upload handling
let selectedFile = null;

function handleFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    // Check file size (50MB limit)
    const maxSize = 50 * 1024 * 1024; // 50MB
    if (file.size > maxSize) {
        showToast('error', 'File Too Large', 'File size must be less than 50MB');
        event.target.value = '';
        return;
    }
    
    selectedFile = file;
    const preview = document.getElementById('filePreview');
    preview.style.display = 'block';
    
    // Format file size
    const fileSize = formatFileSize(file.size);
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    
    let previewHTML = '';
    
    if (isImage) {
        // Show image preview
        const imageUrl = URL.createObjectURL(file);
        previewHTML = `
            <div class="file-preview-image">
                <img src="${imageUrl}" alt="${escapeHtml(file.name)}" />
                <div class="file-preview-overlay">
                    <div class="file-preview-info">
                        <span class="file-preview-name">${escapeHtml(file.name)}</span>
                        <span class="file-preview-size">${fileSize}</span>
                    </div>
                    <button class="file-preview-remove" onclick="clearFileSelection()" aria-label="Remove file">✕</button>
                </div>
            </div>
        `;
    } else if (isVideo) {
        // Show video preview
        const videoUrl = URL.createObjectURL(file);
        previewHTML = `
            <div class="file-preview-video">
                <video src="${videoUrl}" controls></video>
                <div class="file-preview-overlay">
                    <div class="file-preview-info">
                        <span class="file-preview-name">🎥 ${escapeHtml(file.name)}</span>
                        <span class="file-preview-size">${fileSize}</span>
                    </div>
                    <button class="file-preview-remove" onclick="clearFileSelection()" aria-label="Remove file">✕</button>
                </div>
            </div>
        `;
    } else {
        // Show file info for other file types
        const fileIcon = getFileIcon(file.type);
        previewHTML = `
            <div class="file-preview-document">
                <div class="file-preview-icon">${fileIcon}</div>
                <div class="file-preview-info">
                    <span class="file-preview-name">${escapeHtml(file.name)}</span>
                    <span class="file-preview-size">${fileSize}</span>
                </div>
                <button class="file-preview-remove" onclick="clearFileSelection()" aria-label="Remove file">✕</button>
            </div>
        `;
    }
    
    preview.innerHTML = previewHTML;
}

function getFileIcon(mimeType) {
    if (mimeType.includes('pdf')) return '📄';
    if (mimeType.includes('word') || mimeType.includes('document')) return '📝';
    if (mimeType.includes('excel') || mimeType.includes('spreadsheet')) return '📊';
    if (mimeType.includes('powerpoint') || mimeType.includes('presentation')) return '📽️';
    if (mimeType.includes('audio')) return '🎵';
    if (mimeType.includes('zip') || mimeType.includes('archive')) return '📦';
    return '📎';
}

function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
}

function clearFileSelection() {
    // Revoke object URLs to free memory
    const preview = document.getElementById('filePreview');
    if (preview) {
        const img = preview.querySelector('img');
        const video = preview.querySelector('video');
        if (img && img.src.startsWith('blob:')) {
            URL.revokeObjectURL(img.src);
        }
        if (video && video.src.startsWith('blob:')) {
            URL.revokeObjectURL(video.src);
        }
    }
    
    selectedFile = null;
    document.getElementById('fileInput').value = '';
    document.getElementById('filePreview').style.display = 'none';
}

async function uploadAndSendFile(phoneNumber, message) {
    if (!selectedFile) {
        await sendMessage(phoneNumber, message);
        return;
    }
    
    try {
        updateStatus('sending');
        showToast('info', 'Uploading', `Uploading ${selectedFile.name}...`, 3000);
        
        // Create FormData for file upload
        const formData = new FormData();
        formData.append('file', selectedFile);
        
        console.log('Uploading file:', selectedFile.name, 'Size:', selectedFile.size);
        console.log('Upload endpoint:', `${API_BASE}/whatsapp/upload`);
        
        // Upload file to backend
        const uploadResponse = await fetch(`${API_BASE}/whatsapp/upload`, {
            method: 'POST',
            body: formData,
        });
        
        console.log('Upload response status:', uploadResponse.status, uploadResponse.statusText);
        
        if (!uploadResponse.ok) {
            let errorMessage = 'Failed to upload file';
            try {
                const errorData = await uploadResponse.json();
                errorMessage = errorData.message || errorData.error || errorMessage;
            } catch (e) {
                // If response is not JSON, try to get text
                try {
                    const errorText = await uploadResponse.text();
                    if (errorText) {
                        errorMessage = errorText;
                    }
                } catch (e2) {
                    // Use default error message
                }
            }
            throw new Error(errorMessage);
        }
        
        const uploadResult = await uploadResponse.json();
        let mediaUrl = uploadResult.url;
        
        console.log('File uploaded successfully. Public URL:', mediaUrl);
        
        // Check if URL is localhost (won't work with Twilio)
        if (mediaUrl.includes('localhost') || mediaUrl.includes('127.0.0.1')) {
            const errorMsg = 'Cannot send file: URL is localhost. Twilio cannot access localhost URLs.\n\n' +
                'Solutions:\n' +
                '1. Start ngrok: ngrok http 3000\n' +
                '2. Access the UI through ngrok URL (not localhost)\n' +
                '3. Or set PUBLIC_URL environment variable in .env file';
            
            showToast('error', 'Cannot Send File', errorMsg, 8000);
            updateStatus('error');
            clearFileSelection();
            throw new Error('File URL is localhost. Twilio cannot access localhost URLs. Please use ngrok or set PUBLIC_URL environment variable.');
        }
        
        showToast('info', 'Sending', 'Sending media message...', 2000);
        console.log('Sending media message to:', phoneNumber, 'URL:', mediaUrl);
        
        // Validate URL format before sending
        try {
            new URL(mediaUrl);
        } catch (e) {
            throw new Error(`Invalid URL format: ${mediaUrl}`);
        }
        
        // Send media message using the uploaded file URL
        const sendResponse = await fetch(`${API_BASE}/whatsapp/send-media`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                to: phoneNumber,
                mediaUrl: mediaUrl,
                message: message || undefined, // Only include message if provided
                filename: uploadResult.filename, // Include original filename
            }),
        });
        
        const sendResult = await sendResponse.json();
        
        if (sendResponse.ok) {
            updateStatus('success');
            showToast('success', 'Sent', 'Media message sent successfully!');
            
            // Clear file selection
            clearFileSelection();
            
            // If sending to current conversation, check for new messages incrementally
            // WebSocket will handle the update, but this is a fallback
            if (phoneNumber === currentPhoneNumber) {
                // Use incremental update to avoid flickering
                await loadMessages(phoneNumber, false);
            } else {
                // If sending to different number, switch to that conversation
                await selectConversation(phoneNumber);
            }
            
            // Always reload conversations list to update last message
            loadConversations();
        } else {
            updateStatus('error');
            
            // Check for specific Twilio errors and provide helpful messages
            let errorMessage = sendResult.message || 'Failed to send media message';
            
            if (errorMessage.includes('exceeded') && errorMessage.includes('daily messages limit')) {
                errorMessage = 'Twilio Daily Limit Reached\n\n' +
                    'You\'ve exceeded the 50 messages/day limit for Twilio Sandbox.\n\n' +
                    'Solutions:\n' +
                    '1. Wait 24 hours for the limit to reset\n' +
                    '2. Upgrade to a paid Twilio account (unlimited messages)\n' +
                    '3. Use a different Twilio account\n\n' +
                    'The limit resets at midnight Pacific Time.';
            } else if (errorMessage.includes('Account') && errorMessage.includes('exceeded')) {
                errorMessage = 'Twilio Account Limit Reached\n\n' +
                    'Your Twilio account has reached its message limit.\n\n' +
                    'Please upgrade your Twilio account or wait for the limit to reset.';
            }
            
            showToast('error', 'Send Failed', errorMessage, 8000);
        }
    } catch (error) {
        console.error('Error uploading/sending file:', error);
        updateStatus('error');
        showToast('error', 'Upload Failed', error.message || 'Failed to upload or send file. Please try again.');
    }
}

// ============================================
// TOAST NOTIFICATION SYSTEM
// ============================================
function showToast(type, title, message, duration = 3000) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    
    const icons = {
        success: '✅',
        error: '❌',
        warning: '⚠️',
        info: 'ℹ️'
    };
    
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `
        <span class="toast-icon">${icons[type] || icons.info}</span>
        <div class="toast-content">
            <div class="toast-title">${escapeHtml(title)}</div>
            <div class="toast-message">${escapeHtml(message)}</div>
        </div>
        <button class="toast-close" onclick="this.parentElement.remove()">×</button>
    `;
    
    container.appendChild(toast);
    
    // Auto remove after duration
    setTimeout(() => {
        if (toast.parentElement) {
            toast.style.animation = 'fadeOut 0.3s ease-out forwards';
            setTimeout(() => toast.remove(), 300);
        }
    }, duration);
}

// ============================================
// LOADING STATES
// ============================================
function showLoading(type) {
    if (type === 'conversations') {
        const loading = document.getElementById('conversationsLoading');
        const list = document.getElementById('conversationsList');
        if (loading) loading.style.display = 'flex';
        if (list) list.style.display = 'none';
    } else {
        const overlay = document.getElementById('loadingOverlay');
        if (overlay) {
            overlay.style.display = 'flex';
            const text = overlay.querySelector('.loading-text');
            if (text) text.textContent = type || 'Processing...';
        }
    }
}

function hideLoading(type) {
    if (type === 'conversations') {
        const loading = document.getElementById('conversationsLoading');
        const list = document.getElementById('conversationsList');
        if (loading) loading.style.display = 'none';
        if (list) list.style.display = 'block';
    } else {
        const overlay = document.getElementById('loadingOverlay');
        if (overlay) overlay.style.display = 'none';
    }
}

// ============================================
// SEARCH FUNCTIONALITY
// ============================================
function handleSearch(e) {
    const searchTerm = e.target.value.toLowerCase().trim();
    filterConversations(searchTerm);
}

function filterConversations(searchTerm) {
    const listContainer = document.getElementById('conversationsList');
    if (!listContainer) return;
    
    if (!searchTerm) {
        // If no search term, reload from API to get fresh data
        loadConversations();
        return;
    }
    
    // Filter stored conversations
    const filtered = allConversations.filter(conv => 
        conv.phoneNumber.toLowerCase().includes(searchTerm) ||
        (conv.lastMessage && conv.lastMessage.message.toLowerCase().includes(searchTerm))
    );
    
    if (filtered.length === 0) {
        listContainer.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">🔍</div>
                <p>No conversations found</p>
                <p class="empty-state-hint">Try a different search term</p>
            </div>
        `;
        return;
    }
    
    // Render filtered conversations
    const currentPhones = new Set(filtered.map(c => c.phoneNumber));
    listContainer.innerHTML = filtered.map((conv) => {
        const lastMessage = conv.lastMessage;
        const time = formatTime(lastMessage.timestamp);
        const date = formatDate(lastMessage.timestamp);
        
        // Build preview text with attachment indicators
        let preview = '';
        if (lastMessage.attachments && lastMessage.attachments.length > 0) {
            const attachments = lastMessage.attachments;
            const imageCount = attachments.filter(att => 
                (att.mediaType === 'image' || att.mediaType === 'sticker') || 
                (att.contentType && att.contentType.startsWith('image/'))
            ).length;
            const videoCount = attachments.filter(att => 
                att.mediaType === 'video' || (att.contentType && att.contentType.startsWith('video/'))
            ).length;
            const audioCount = attachments.filter(att => 
                att.mediaType === 'audio' || (att.contentType && att.contentType.startsWith('audio/'))
            ).length;
            const docCount = attachments.length - imageCount - videoCount - audioCount;
            
            const parts = [];
            if (imageCount > 0) {
                const stickerCount = attachments.filter(att => att.mediaType === 'sticker').length;
                const regularImages = imageCount - stickerCount;
                if (stickerCount > 0) parts.push(`🎨 ${stickerCount} sticker${stickerCount > 1 ? 's' : ''}`);
                if (regularImages > 0) parts.push(`📷 ${regularImages} image${regularImages > 1 ? 's' : ''}`);
            }
            if (videoCount > 0) parts.push(`🎥 ${videoCount} video${videoCount > 1 ? 's' : ''}`);
            if (audioCount > 0) parts.push(`🎵 ${audioCount} audio${audioCount > 1 ? 's' : ''}`);
            if (docCount > 0) parts.push(`📎 ${docCount} document${docCount > 1 ? 's' : ''}`);
            
            preview = parts.join(', ');
            if (lastMessage.message && !lastMessage.message.startsWith('📎')) {
                preview = lastMessage.message.substring(0, 30) + (lastMessage.message.length > 30 ? '...' : '') + ' • ' + preview;
            }
        } else {
            preview = lastMessage.message.length > 50 
                ? lastMessage.message.substring(0, 50) + '...' 
                : lastMessage.message;
        }
        
        const escapedPhone = conv.phoneNumber.replace(/'/g, "\\'");
        const isActive = conv.phoneNumber === currentPhoneNumber;
        
        return `
            <div class="conversation-item ${isActive ? 'active' : ''}" 
                 onclick="selectConversation('${escapedPhone}')"
                 data-phone="${conv.phoneNumber}">
                <div class="conversation-phone">${formatPhoneNumber(conv.phoneNumber)}</div>
                <div class="conversation-preview">${escapeHtml(preview)}</div>
                <div class="conversation-meta">
                    <span>${conv.messageCount} messages</span>
                    <span>${date} ${time}</span>
                </div>
            </div>
        `;
    }).join('');
}

// ============================================
// KEYBOARD SHORTCUTS
// ============================================
function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        // Ctrl/Cmd + K: Focus search
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            const searchInput = document.getElementById('conversationSearch');
            if (searchInput) {
                searchInput.focus();
                searchInput.select();
            }
        }
        
        // Ctrl/Cmd + N: New message
        if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
            e.preventDefault();
            const newMessageBtn = document.getElementById('newMessageBtn');
            if (newMessageBtn) newMessageBtn.click();
        }
        
        // Escape: Close modals
        if (e.key === 'Escape') {
            const modal = document.getElementById('newMessageModal');
            if (modal && modal.style.display === 'block') {
                modal.style.display = 'none';
            }
            closeImageModal();
        }
        
        // Focus message input when typing (if not in input/textarea)
        if (!e.ctrlKey && !e.metaKey && !e.altKey && 
            e.key.length === 1 && 
            !['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
            const messageInput = document.getElementById('messageInput');
            if (messageInput && currentPhoneNumber) {
                messageInput.focus();
            }
        }
    });
}

function showKeyboardHints() {
    const hint = document.createElement('div');
    hint.className = 'keyboard-hint';
    hint.innerHTML = `
        <span><kbd>Ctrl</kbd> + <kbd>K</kbd> Search</span>
        <span><kbd>Ctrl</kbd> + <kbd>N</kbd> New</span>
        <span><kbd>Esc</kbd> Close</span>
    `;
    document.body.appendChild(hint);
}

// ============================================
// UTILITY FUNCTIONS
// ============================================
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

// ============================================
// EMOJI PICKER FUNCTIONALITY
// ============================================
let currentEmojiTarget = null; // Track which input/textarea is active

// Common emojis organized by category
const emojiCategories = {
    'Smileys & People': ['😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙', '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🤐', '🤨', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮', '🤧', '🥵', '🥶', '😶‍🌫️', '😵', '😵‍💫', '🤯', '🤠', '🥳', '😎', '🤓', '🧐'],
    'Gestures': ['👋', '🤚', '🖐', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️', '👍', '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '👐', '🤲', '🤝', '🙏', '✍️', '💪', '🦾', '🦿', '🦵', '🦶', '👂', '🦻', '👃'],
    'Emotions': ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '☮️', '✝️', '☪️', '🕉', '☸️', '✡️', '🔯', '🕎', '☯️', '☦️', '🛐', '⛎', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓', '🆔', '⚛️', '🉑', '☢️', '☣️'],
    'Activities': ['⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🥏', '🎱', '🏓', '🏸', '🏒', '🏑', '🥍', '🏏', '🥅', '⛳', '🏹', '🎣', '🥊', '🥋', '🎽', '🛹', '🛷', '⛸️', '🥌', '🎿', '⛷️', '🏂', '🏋️‍♀️', '🤼‍♀️', '🤸‍♀️', '⛹️‍♀️', '🤺', '🤾‍♀️', '🏌️‍♀️', '🏇', '🧘‍♀️', '🏄‍♀️', '🏊‍♀️', '🤽‍♀️', '🚣‍♀️', '🧗‍♀️', '🚵‍♀️', '🚴‍♀️', '🏆', '🥇', '🥈', '🥉', '🏅', '🎖️', '🏵️', '🎗️', '🎫', '🎟️', '🎪', '🤹‍♀️', '🎭', '🩰', '🎨', '🎬', '🎤', '🎧', '🎼', '🎹', '🥁', '🎷', '🎺', '🎸', '🪕', '🎻', '🎲', '♟️', '🎯', '🎳', '🎮', '🎰', '🧩'],
    'Food & Drink': ['🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🍈', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', '🍅', '🍆', '🥑', '🥦', '🥬', '🥒', '🌶️', '🌽', '🥕', '🥔', '🍠', '🥐', '🥯', '🍞', '🥖', '🥨', '🧀', '🥚', '🍳', '🥞', '🥓', '🥩', '🍗', '🍖', '🦴', '🌭', '🍔', '🍟', '🍕', '🥪', '🥙', '🌮', '🌯', '🥗', '🥘', '🥫', '🍝', '🍜', '🍲', '🍛', '🍣', '🍱', '🥟', '🦪', '🍤', '🍙', '🍚', '🍘', '🍥', '🥠', '🥮', '🍢', '🍡', '🍧', '🍨', '🍦', '🥧', '🍰', '🎂', '🍮', '🍭', '🍬', '🍫', '🍿', '🍩', '🍪', '🌰', '🥜', '🍯', '🥛', '🍼', '☕️', '🍵', '🥤', '🍶', '🍺', '🍻', '🥂', '🍷', '🥃', '🍸', '🍹', '🧃', '🧉', '🧊', '🥄', '🍴', '🍽', '🥣', '🥡', '🥢'],
    'Travel & Places': ['🚗', '🚕', '🚙', '🚌', '🚎', '🏎', '🚓', '🚑', '🚒', '🚐', '🚚', '🚛', '🚜', '🛴', '🚲', '🛵', '🏍', '🛺', '🚨', '🚔', '🚍', '🚘', '🚖', '🚡', '🚠', '🚟', '🚃', '🚋', '🚞', '🚝', '🚄', '🚅', '🚈', '🚂', '🚆', '🚇', '🚊', '🚉', '✈️', '🛫', '🛬', '🛩', '💺', '🚁', '🚟', '🚠', '🚡', '🛰', '🚀', '🛸', '🛎', '🧳', '⌛', '⏳', '⌚', '⏰', '⏱', '⏲', '🕰', '🕛', '🕧', '🕐', '🕜', '🕑', '🕝', '🕒', '🕞', '🕓', '🕟', '🕔', '🕠', '🕕', '🕡', '🕖', '🕢', '🕗', '🕣', '🕘', '🕤', '🕙', '🕥', '🕚', '🕦'],
    'Objects': ['💎', '🔪', '⚔️', '🗡', '🛡', '🚬', '⚰️', '⚱️', '🏺', '🔮', '📿', '💈', '⚗️', '🔭', '🔬', '🕳', '💊', '💉', '🧬', '🦠', '🧫', '🧪', '🌡', '🧹', '🧺', '🧻', '🚽', '🚰', '🚿', '🛁', '🛀', '🧼', '🧽', '🧴', '🛎', '🔑', '🗝', '🚪', '🪑', '🛋', '🛏', '🛌', '🧸', '🖼', '🛍', '🛒', '🎁', '🎈', '🎏', '🎀', '🪄', '🪅', '🪆', '🪡', '🧵', '🪢', '👓', '🕶', '🥽', '🥼', '🦺', '👔', '👕', '👖', '🧣', '🧤', '🧥', '🧦', '👗', '👘', '🥻', '🩱', '🩲', '🩳', '👙', '👚', '👛', '👜', '👝', '🛍', '🎒', '👞', '👟', '🥾', '🥿', '👠', '👡', '🩰', '👢', '🪖', '⛑', '🎩', '🎓', '🧢', '👒', '🎪', '🎭', '🩹', '🩺', '💼', '💻', '🖥', '🖨', '⌨️', '🖱', '🖲', '🕹', '🗜', '💾', '💿', '📀', '📼', '📷', '📸', '📹', '🎥', '📽', '🎞', '📞', '☎️', '📟', '📠', '📺', '📻', '🎙', '🎚', '🎛', '🧭', '⏱', '⏲', '⏰', '🕰', '⌚', '📱', '📲', '💻', '⌨️', '🖥', '🖨', '🖱', '🖲', '🕹', '🗜', '💾', '💿', '📀', '📼', '📷', '📸', '📹', '🎥', '📽', '🎞', '📞', '☎️', '📟', '📠', '📺', '📻', '🎙', '🎚', '🎛', '🧭', '⏱', '⏲', '⏰', '🕰', '⌚', '📱', '📲'],
    'Symbols': ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '☮️', '✝️', '☪️', '🕉', '☸️', '✡️', '🔯', '🕎', '☯️', '☦️', '🛐', '⛎', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐', '♑', '♒', '♓', '🆔', '⚛️', '🉑', '☢️', '☣️', '📴', '📳', '🈶', '🈚', '🈸', '🈺', '🈷️', '✴️', '🆚', '💮', '🉐', '㊙️', '㊗️', '🈴', '🈵', '🈹', '🈲', '🅰️', '🅱️', '🆎', '🆑', '🅾️', '🆘', '❌', '⭕', '🛑', '⛔', '📛', '🚫', '💯', '💢', '♨️', '🚷', '🚯', '🚳', '🚱', '🔞', '📵', '🚭', '❗', '❕', '❓', '❔', '‼️', '⁉️', '🔅', '🔆', '〽️', '⚠️', '🚸', '🔱', '⚜️', '🔰', '♻️', '✅', '🈯', '💹', '❇️', '✳️', '❎', '🌐', '💠', 'Ⓜ️', '🌀', '💤', '🏧', '🚾', '♿', '🅿️', '🈳', '🈂️', '🛂', '🛃', '🛄', '🛅', '🚹', '🚺', '🚼', '🚻', '🚮', '🎦', '📶', '🈁', '🔣', 'ℹ️', '🔤', '🔡', '🔠', '🆖', '🆗', '🆙', '🆒', '🆕', '🆓', '0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟', '🔢', '#️⃣', '*️⃣', '⏏️', '▶️', '⏸', '⏯', '⏹', '⏺', '⏭', '⏮', '⏩', '⏪', '⏫', '⏬', '◀️', '🔼', '🔽', '➡️', '⬅️', '⬆️', '⬇️', '↗️', '↘️', '↙️', '↖️', '↕️', '↔️', '↪️', '↩️', '⤴️', '⤵️', '🔀', '🔁', '🔂', '🔄', '🔃', '🎵', '🎶', '➕', '➖', '➗', '✖️', '💲', '💱', '™️', '©️', '®️', '〰️', '➰', '➿', '🔚', '🔛', '🔜', '🔝', '✔️', '☑️', '🔘', '⚪', '⚫', '🔴', '🔵', '🟠', '🟡', '🟢', '🟣', '🟤', '⬛', '⬜', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🟫', '🔶', '🔷', '🔸', '🔹', '🔺', '🔻', '💠', '🔘', '🔳', '🔲']
};

function initializeEmojiPicker() {
    const emojiPickerContent = document.getElementById('emojiPickerContent');
    if (!emojiPickerContent) return;
    
    let html = '';
    for (const [category, emojis] of Object.entries(emojiCategories)) {
        html += `<div class="emoji-category">${category}</div>`;
        emojis.forEach(emoji => {
            html += `<div class="emoji-item" onclick="insertEmoji('${emoji}')" title="${emoji}">${emoji}</div>`;
        });
    }
    emojiPickerContent.innerHTML = html;
}

function toggleEmojiPicker() {
    const picker = document.getElementById('emojiPicker');
    if (!picker) return;
    
    const isVisible = picker.style.display !== 'none';
    
    if (!isVisible) {
        // Reset positioning for main message input
        picker.style.position = 'absolute';
        picker.style.top = 'auto';
        picker.style.left = '0';
        picker.style.bottom = '60px';
        picker.style.display = 'flex';
        
        currentEmojiTarget = 'messageInput';
        // Close picker when clicking outside
        setTimeout(() => {
            document.addEventListener('click', closeEmojiPickerOnOutsideClick);
        }, 0);
    } else {
        picker.style.display = 'none';
        document.removeEventListener('click', closeEmojiPickerOnOutsideClick);
    }
}

function toggleEmojiPickerForTextarea(textareaId) {
    const picker = document.getElementById('emojiPicker');
    if (!picker) return;
    
    // Create a floating picker for textarea
    const textarea = document.getElementById(textareaId);
    if (!textarea) return;
    
    const isVisible = picker.style.display !== 'none';
    
    if (!isVisible) {
        // Position picker near textarea
        const rect = textarea.getBoundingClientRect();
        picker.style.position = 'fixed';
        picker.style.bottom = 'auto';
        
        // Calculate position - try to show above textarea, or below if not enough space
        const pickerHeight = 420;
        const spaceAbove = rect.top;
        const spaceBelow = window.innerHeight - rect.bottom;
        
        if (spaceAbove > pickerHeight) {
            // Show above textarea
            picker.style.top = `${rect.top - pickerHeight - 10}px`;
        } else {
            // Show below textarea
            picker.style.top = `${rect.bottom + 10}px`;
        }
        
        picker.style.left = `${Math.min(rect.left, window.innerWidth - 330)}px`;
        picker.style.display = 'flex';
        
        currentEmojiTarget = textareaId;
        setTimeout(() => {
            document.addEventListener('click', closeEmojiPickerOnOutsideClick);
        }, 0);
    } else {
        picker.style.display = 'none';
        document.removeEventListener('click', closeEmojiPickerOnOutsideClick);
    }
}

function closeEmojiPickerOnOutsideClick(e) {
    const picker = document.getElementById('emojiPicker');
    const button = document.getElementById('emojiPickerBtn');
    
    if (picker && !picker.contains(e.target) && 
        button && !button.contains(e.target) &&
        !e.target.closest('.emoji-picker-button-inline')) {
        picker.style.display = 'none';
        document.removeEventListener('click', closeEmojiPickerOnOutsideClick);
    }
}

function insertEmoji(emoji) {
    if (!currentEmojiTarget) return;
    
    const target = document.getElementById(currentEmojiTarget);
    if (!target) return;
    
    // Insert emoji at cursor position
    const start = target.selectionStart || 0;
    const end = target.selectionEnd || 0;
    const text = target.value;
    
    target.value = text.substring(0, start) + emoji + text.substring(end);
    target.focus();
    
    // Set cursor position after inserted emoji
    const newPosition = start + emoji.length;
    target.setSelectionRange(newPosition, newPosition);
    
    // Don't close picker, allow multiple emoji selection
}

// QR Code Modal Functions
function showQrCodeModal(qrCodeImageUrl) {
    const qrCodeModal = document.getElementById('qrCodeModal');
    const qrCodeImage = document.getElementById('qrCodeImage');
    
    // Set the QR code image source
    // QR code images should be placed in: ui/assets/qr-codes/
    // Examples: ui/assets/qr-codes/qr-code.png, ui/assets/qr-codes/whatsapp-qr.png
    
    // Default QR code path - looks for QR code images in assets folder
    // Files in ui/assets/qr-codes/ are accessible at /ui/assets/qr-codes/
    // You can add multiple QR codes and change the filename here
    const defaultQrCodePath = '/ui/assets/qr-codes/qr-code.png'; // Change filename as needed
    
    if (qrCodeImageUrl) {
        qrCodeImage.src = qrCodeImageUrl;
    } else {
        // Use the default path from assets folder
        qrCodeImage.src = defaultQrCodePath;
    }
    
    // Handle image load error
    qrCodeImage.onerror = function() {
        console.error('QR Code image not found:', qrCodeImage.src);
        qrCodeImage.alt = 'QR Code image not found. Please add QR code image to ui/assets/qr-codes/ folder.';
        qrCodeImage.style.display = 'none';
        const container = document.querySelector('.qr-code-container');
        if (container) {
            container.innerHTML = `
                <div style="padding: 20px; color: var(--text-secondary);">
                    <p style="margin-bottom: 10px;">⚠️ QR Code image not found</p>
                    <p style="font-size: 14px;">Please add your QR code image to:</p>
                    <code style="background: var(--bg-tertiary); padding: 4px 8px; border-radius: 4px; display: inline-block; margin-top: 8px;">ui/assets/qr-codes/qr-code.png</code>
                </div>
            `;
        }
    };
    
    // Reset image display on success
    qrCodeImage.onload = function() {
        qrCodeImage.style.display = 'block';
    };
    
    qrCodeModal.style.display = 'block';
}

function hideQrCodeModal() {
    const qrCodeModal = document.getElementById('qrCodeModal');
    qrCodeModal.style.display = 'none';
}

// ============================================
// PRODUCTS MANAGEMENT
// ============================================

let currentEditingProductId = null;

async function loadProducts() {
    const productsList = document.getElementById('productsList');
    const productsLoading = document.getElementById('productsLoading');
    const productsEmpty = document.getElementById('productsEmpty');
    
    productsLoading.style.display = 'flex';
    productsEmpty.style.display = 'none';
    
    try {
        const response = await fetch(`${API_BASE}/whatsapp/products`);
        const data = await response.json();
        
        productsLoading.style.display = 'none';
        
        if (data.products && data.products.length > 0) {
            productsEmpty.style.display = 'none';
            renderProducts(data.products);
        } else {
            productsEmpty.style.display = 'flex';
            productsList.innerHTML = '';
            productsList.appendChild(productsEmpty);
        }
    } catch (error) {
        console.error('Error loading products:', error);
        productsLoading.style.display = 'none';
        showToast('Failed to load products', 'error');
    }
}

function renderProducts(products) {
    const productsList = document.getElementById('productsList');
    const productsEmpty = document.getElementById('productsEmpty');
    
    productsList.innerHTML = '';
    productsEmpty.style.display = 'none';
    
    products.forEach(product => {
        const productCard = createProductCard(product);
        productsList.appendChild(productCard);
    });
}

function createProductCard(product) {
    const card = document.createElement('div');
    card.className = 'product-card';
    card.innerHTML = `
        <div class="product-card-header">
            <h3 class="product-card-title">${escapeHtml(product.name)}</h3>
            <div class="product-card-actions">
                <button class="product-card-action-btn" onclick="editProduct('${product.id}')" title="Edit">
                    ✏️ Edit
                </button>
                <button class="product-card-action-btn delete" onclick="deleteProduct('${product.id}', ${JSON.stringify(product.name)})" title="Delete">
                    🗑️ Delete
                </button>
            </div>
        </div>
        <p class="product-card-description">${product.description ? escapeHtml(product.description) : '<em style="color: var(--text-muted);">No description</em>'}</p>
        <div class="product-card-footer">
            <div class="product-card-order">
                <span>📊</span>
                <span>Order: ${product.display_order || 0}</span>
            </div>
            <div style="color: var(--text-muted); font-size: 11px;">
                ${new Date(product.created_at).toLocaleDateString()}
            </div>
        </div>
    `;
    return card;
}

function showProductsModal() {
    const productsModal = document.getElementById('productsModal');
    productsModal.style.display = 'block';
    loadProducts();
}

function hideProductsModal() {
    const productsModal = document.getElementById('productsModal');
    productsModal.style.display = 'none';
}

function showProductFormModal(productId = null) {
    const productFormModal = document.getElementById('productFormModal');
    const productFormTitle = document.getElementById('productFormTitle');
    const productFormSubmitText = document.getElementById('productFormSubmitText');
    const productForm = document.getElementById('productForm');
    
    currentEditingProductId = productId;
    
    if (productId) {
        productFormTitle.textContent = 'Edit Product';
        productFormSubmitText.textContent = 'Update Product';
        loadProductForEdit(productId);
    } else {
        productFormTitle.textContent = 'Add Product';
        productFormSubmitText.textContent = 'Save Product';
        productForm.reset();
        document.getElementById('productDisplayOrder').value = '0';
    }
    
    productFormModal.style.display = 'block';
}

function hideProductFormModal() {
    const productFormModal = document.getElementById('productFormModal');
    productFormModal.style.display = 'none';
    currentEditingProductId = null;
    document.getElementById('productForm').reset();
}

async function loadProductForEdit(productId) {
    try {
        const response = await fetch(`${API_BASE}/whatsapp/products/${productId}`);
        const data = await response.json();
        
        if (data.product) {
            document.getElementById('productName').value = data.product.name || '';
            document.getElementById('productDescription').value = data.product.description || '';
            document.getElementById('productDisplayOrder').value = data.product.display_order || 0;
        }
    } catch (error) {
        console.error('Error loading product:', error);
        showToast('Failed to load product details', 'error');
    }
}

async function handleProductFormSubmit() {
    const name = document.getElementById('productName').value.trim();
    const description = document.getElementById('productDescription').value.trim();
    const displayOrder = parseInt(document.getElementById('productDisplayOrder').value) || 0;
    
    if (!name) {
        showToast('Product name is required', 'error');
        return;
    }
    
    try {
        const url = currentEditingProductId 
            ? `${API_BASE}/whatsapp/products/${currentEditingProductId}`
            : `${API_BASE}/whatsapp/products`;
        
        const method = currentEditingProductId ? 'POST' : 'POST';
        const body = currentEditingProductId
            ? { name, description, displayOrder }
            : { name, description, displayOrder };
        
        const response = await fetch(url, {
            method,
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });
        
        if (!response.ok) {
            throw new Error('Failed to save product');
        }
        
        const data = await response.json();
        showToast(
            currentEditingProductId ? 'Product updated successfully' : 'Product created successfully',
            'success'
        );
        
        hideProductFormModal();
        
        // Reload products immediately - don't wait
        loadProducts();
        
        // Reset form
        currentEditingProductId = null;
        document.getElementById('productName').value = '';
        document.getElementById('productDescription').value = '';
        document.getElementById('productDisplayOrder').value = '0';
    } catch (error) {
        console.error('Error saving product:', error);
        showToast('Failed to save product', 'error');
    }
}

async function editProduct(productId) {
    showProductFormModal(productId);
}

async function deleteProduct(productId, productName) {
    if (!confirm(`Are you sure you want to delete "${productName}"?\n\nThis action cannot be undone.`)) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/whatsapp/products/${productId}`, {
            method: 'DELETE',
        });
        
        if (!response.ok) {
            throw new Error('Failed to delete product');
        }
        
        showToast('Product deleted successfully', 'success');
        loadProducts();
    } catch (error) {
        console.error('Error deleting product:', error);
        showToast('Failed to delete product', 'error');
    }
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Make functions available globally
window.selectConversation = selectConversation;
window.clearFileSelection = clearFileSelection;
window.showToast = showToast;
window.toggleEmojiPicker = toggleEmojiPicker;
window.toggleEmojiPickerForTextarea = toggleEmojiPickerForTextarea;
window.insertEmoji = insertEmoji;
window.showQrCodeModal = showQrCodeModal;
window.hideQrCodeModal = hideQrCodeModal;
window.editProduct = editProduct;
window.deleteProduct = deleteProduct;

// ============================================
// CONVERSATION MANAGEMENT
// ============================================

async function clearConversation(phoneNumber) {
    try {
        const encodedPhone = encodeURIComponent(phoneNumber);
        const response = await fetch(`${API_BASE}/whatsapp/messages/${encodedPhone}`, {
            method: 'DELETE',
        });
        
        if (!response.ok) {
            throw new Error('Failed to clear conversation');
        }
        
        showToast('Conversation cleared successfully', 'success');
        // Reload messages (will be empty now)
        await loadMessages(phoneNumber);
        // Reload conversations list
        loadConversations();
    } catch (error) {
        console.error('Error clearing conversation:', error);
        showToast('Failed to clear conversation', 'error');
    }
}

async function deleteConversation(phoneNumber) {
    try {
        const encodedPhone = encodeURIComponent(phoneNumber);
        const response = await fetch(`${API_BASE}/whatsapp/conversations/${encodedPhone}`, {
            method: 'DELETE',
        });
        
        if (!response.ok) {
            throw new Error('Failed to delete conversation');
        }
        
        const data = await response.json();
        showToast(data.message || 'Conversation deleted successfully', 'success');
        
        // Close the conversation view
        currentPhoneNumber = null;
        document.getElementById('noSelection').style.display = 'block';
        document.getElementById('messagesContainer').style.display = 'none';
        
        // Reload conversations list (deleted one should not appear)
        loadConversations();
    } catch (error) {
        console.error('Error deleting conversation:', error);
        showToast('Failed to delete conversation', 'error');
    }
}

