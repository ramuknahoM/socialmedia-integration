const API_BASE = window.location.origin;

let currentUserId = null;
let refreshInterval = null;
let allConversations = [];
let socket = null;
let selectedFile = null;
let buttonCount = 0;

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    loadConversations();
    setupEventListeners();
    connectWebSocket();
    startAutoRefresh();
    setupKeyboardShortcuts();
    initializeEmojiPicker();
    setupButtonsForm();
});

// WebSocket connection
function connectWebSocket() {
    try {
        socket = io(`${API_BASE}/line`, {
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionAttempts: 5,
        });

        socket.on('connect', () => {
            console.log('✅ LINE WebSocket connected');
            showToast('Connected to real-time updates', 'success');
            updateStatus('connected');
            
            // Restart auto-refresh to disable polling when WebSocket is connected
            startAutoRefresh();
            
            if (currentUserId) {
                socket.emit('subscribeConversation', { userId: currentUserId });
            }
        });

        socket.on('disconnect', () => {
            console.log('❌ LINE WebSocket disconnected');
            showToast('Disconnected from real-time updates', 'warning');
            updateStatus('disconnected');
        });

        socket.on('connected', (data) => {
            console.log('WebSocket connected:', data);
        });

        socket.on('newMessage', (data) => {
            console.log('📩 New LINE message received:', data);
            const { userId, message } = data;
            
            if (currentUserId === userId) {
                // Add message incrementally (checks for duplicates internally)
                addMessageToUI(message);
            }
            
            // Only update conversations list, don't reload messages (already added above)
            loadConversations();
        });

        socket.on('conversationUpdate', (data) => {
            console.log('💬 LINE conversation updated:', data);
            // Only update conversations list
            loadConversations();
            
            // Don't reload messages here - newMessage event already handles it
            // This prevents duplicate message display
        });

        socket.on('error', (error) => {
            console.error('WebSocket error:', error);
        });
    } catch (error) {
        console.error('Failed to connect WebSocket:', error);
    }
}

function addMessageToUI(message) {
    const messagesList = document.getElementById('messagesList');
    if (!messagesList) {
        console.warn('⚠️  messagesList element not found');
        return;
    }
    
    // Check if message already exists (prevent duplicates)
    const existingMessage = messagesList.querySelector(`[data-message-id="${message.id}"]`);
    if (existingMessage) {
        console.log(`⚠️  Message ${message.id} already exists in UI, skipping duplicate`);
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
    
    // Preserve scroll position - only auto-scroll if user was at bottom
    const wasScrolledToBottom = messagesList.scrollHeight - messagesList.scrollTop <= messagesList.clientHeight + 100;
    
    messagesList.insertAdjacentHTML('beforeend', messageHtml);
    
    // Only auto-scroll if user was already at bottom
    if (wasScrolledToBottom) {
        setTimeout(() => {
            messagesList.scrollTop = messagesList.scrollHeight;
        }, 50);
    }
    
    console.log(`✅ Added message ${message.id} to UI (incremental, no reload)`);
}

function setupEventListeners() {
    document.getElementById('newMessageBtn').addEventListener('click', () => {
        document.getElementById('newMessageModal').style.display = 'block';
    });

    document.getElementById('sendImageBtn').addEventListener('click', () => {
        document.getElementById('sendImageModal').style.display = 'block';
    });

    document.getElementById('sendButtonsBtn').addEventListener('click', () => {
        document.getElementById('sendButtonsModal').style.display = 'block';
    });

    document.getElementById('clearBtn').addEventListener('click', clearAllMessages);
    document.getElementById('clearConversationBtn').addEventListener('click', clearConversation);
    document.getElementById('deleteConversationBtn').addEventListener('click', deleteConversation);

    document.getElementById('newMessageForm').addEventListener('submit', handleNewMessageForm);
    document.getElementById('sendImageForm').addEventListener('submit', handleSendImage);
    document.getElementById('sendButtonsForm').addEventListener('submit', handleSendButtons);
    document.getElementById('messageForm')?.addEventListener('submit', sendMessageFromInput);
    document.getElementById('sendBtn').addEventListener('click', sendMessageFromInput);
    document.getElementById('sendNewMessageBtn').addEventListener('click', sendNewMessage);

    document.getElementById('closeNewMessageModal').addEventListener('click', () => {
        document.getElementById('newMessageModal').style.display = 'none';
    });
    document.getElementById('closeSendImageModal').addEventListener('click', () => {
        document.getElementById('sendImageModal').style.display = 'none';
    });
    document.getElementById('closeSendButtonsModal').addEventListener('click', () => {
        document.getElementById('sendButtonsModal').style.display = 'none';
    });

    document.getElementById('conversationSearch').addEventListener('input', debounce(handleSearch, 300));

    document.getElementById('messageInput')?.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessageFromInput();
        }
    });

    document.getElementById('fileInput')?.addEventListener('change', handleFileSelect);

    // Modal backdrop clicks
    window.addEventListener('click', (e) => {
        if (e.target.id === 'newMessageModal' || e.target.classList.contains('modal-backdrop')) {
            document.getElementById('newMessageModal').style.display = 'none';
        }
        if (e.target.id === 'sendImageModal' || e.target.classList.contains('modal-backdrop')) {
            document.getElementById('sendImageModal').style.display = 'none';
        }
        if (e.target.id === 'sendButtonsModal' || e.target.classList.contains('modal-backdrop')) {
            document.getElementById('sendButtonsModal').style.display = 'none';
        }
        if (e.target.id === 'imageModal' || e.target.classList.contains('image-modal-backdrop')) {
            closeImageModal();
        }
    });

    // Image modal close
    document.querySelector('.image-modal-close')?.addEventListener('click', closeImageModal);

    // Character count for buttons message
    document.getElementById('buttonsMessageInput')?.addEventListener('input', (e) => {
        const count = e.target.value.length;
        document.getElementById('buttonsCharCount').textContent = count;
    });
}

function setupButtonsForm() {
    document.getElementById('addButtonBtn')?.addEventListener('click', () => {
        if (buttonCount >= 4) {
            showToast('Maximum 4 buttons allowed', 'error');
            return;
        }
        addButtonField();
    });
}

function addButtonField() {
    buttonCount++;
    const buttonsList = document.getElementById('buttonsList');
    const buttonDiv = document.createElement('div');
    buttonDiv.className = 'button-field';
    buttonDiv.innerHTML = `
        <div class="form-group" style="margin-bottom: 12px; border: 1px solid var(--border-color); padding: 12px; border-radius: 8px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <label class="form-label" style="margin: 0;">Button ${buttonCount}</label>
                <button type="button" class="btn btn-sm btn-danger" onclick="removeButtonField(this)">Remove</button>
            </div>
            <select class="form-input" name="buttonType${buttonCount}" required style="margin-bottom: 8px;">
                <option value="message">Message</option>
                <option value="uri">URL</option>
                <option value="postback">Postback</option>
            </select>
            <input type="text" class="form-input" name="buttonLabel${buttonCount}" placeholder="Button Label" required style="margin-bottom: 8px;">
            <input type="text" class="form-input" name="buttonText${buttonCount}" placeholder="Text (for message type)" style="margin-bottom: 8px;">
            <input type="url" class="form-input" name="buttonUri${buttonCount}" placeholder="URL (for uri type)" style="margin-bottom: 8px; display: none;">
            <input type="text" class="form-input" name="buttonData${buttonCount}" placeholder="Data (for postback type)" style="display: none;">
        </div>
    `;
    buttonsList.appendChild(buttonDiv);

    // Show/hide fields based on type
    const select = buttonDiv.querySelector('select');
    select.addEventListener('change', function() {
        const textInput = buttonDiv.querySelector(`input[name="buttonText${buttonCount}"]`);
        const uriInput = buttonDiv.querySelector(`input[name="buttonUri${buttonCount}"]`);
        const dataInput = buttonDiv.querySelector(`input[name="buttonData${buttonCount}"]`);
        
        textInput.style.display = this.value === 'message' ? 'block' : 'none';
        uriInput.style.display = this.value === 'uri' ? 'block' : 'none';
        dataInput.style.display = this.value === 'postback' ? 'block' : 'none';
    });
}

function removeButtonField(btn) {
    btn.closest('.button-field').remove();
    buttonCount--;
}

async function loadConversations() {
    try {
        const response = await fetch(`${API_BASE}/line/conversations`);
        const conversations = await response.json();
        allConversations = conversations || [];
        
        const listContainer = document.getElementById('conversationsList');
        const searchInput = document.getElementById('conversationSearch');
        const searchTerm = searchInput?.value.toLowerCase().trim() || '';
        
        const filteredConversations = searchTerm 
            ? conversations.filter(conv => 
                conv.userId.toLowerCase().includes(searchTerm) ||
                (conv.lastMessage && conv.lastMessage.message.toLowerCase().includes(searchTerm))
            )
            : conversations;
        
        if (!filteredConversations || filteredConversations.length === 0) {
            listContainer.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">💬</div>
                    <p>${searchTerm ? 'No conversations found' : 'No conversations yet'}</p>
                    <p class="empty-state-hint">${searchTerm ? 'Try a different search term' : 'Start a new conversation to begin'}</p>
                </div>
            `;
            return;
        }

        listContainer.innerHTML = filteredConversations.map(conv => {
            const lastMessage = conv.lastMessage;
            const time = formatTime(lastMessage.timestamp);
            const preview = lastMessage.message.length > 50 
                ? lastMessage.message.substring(0, 50) + '...' 
                : lastMessage.message;
            const escapedUserId = escapeHtml(conv.userId);
            // Use display name if available, otherwise show User ID
            const displayName = conv.displayName || conv.userId.substring(0, 20) + (conv.userId.length > 20 ? '...' : '');
            const escapedDisplayName = escapeHtml(displayName);
            
            return `
                <div class="conversation-item ${conv.userId === currentUserId ? 'active' : ''}" 
                     onclick="selectConversationFromList(this)"
                     data-user-id="${escapedUserId}">
                    <div class="conversation-avatar">💚</div>
                    <div class="conversation-details">
                        <div class="conversation-name">${escapedDisplayName}</div>
                        <div class="conversation-preview">${escapeHtml(preview)}</div>
                        <div class="conversation-meta">
                            <span>${time}</span>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
        
        updateStatus('success');
    } catch (error) {
        console.error('Error loading conversations:', error);
        updateStatus('error');
    }
}

function selectConversationFromList(element) {
    const userId = element.getAttribute('data-user-id');
    if (userId) {
        selectConversation(userId);
    } else {
        console.error('❌ No userId found in conversation item');
    }
}

async function selectConversation(userId) {
    console.log(`💬 Selecting conversation for userId: ${userId}`);
    if (socket && currentUserId) {
        socket.emit('unsubscribeConversation', { userId: currentUserId });
    }
    
    // Reset message tracking when switching conversations
    if (currentUserId !== userId) {
        lastLineMessageCount = 0;
        lastLineMessageIds.clear();
    }
    
    currentUserId = userId;
    loadConversations();
    // Force full reload when switching conversations
    await loadMessages(userId, true);
    
    if (socket && socket.connected) {
        socket.emit('subscribeConversation', { userId });
    }
    
    document.getElementById('noSelection').style.display = 'none';
    document.getElementById('messagesContainer').style.display = 'flex';
    
    // Get display name from conversations list
    const conversation = allConversations.find(c => c.userId === userId);
    const displayName = conversation?.displayName || userId.substring(0, 20) + (userId.length > 20 ? '...' : '');
    document.getElementById('currentUserId').textContent = displayName;
}

// Track message state for incremental updates
let lastLineMessageCount = 0;
let lastLineMessageIds = new Set();

async function loadMessages(userId, forceFullReload = false) {
    try {
        console.log(`📨 Loading messages for userId: ${userId}`);
        const url = `${API_BASE}/line/messages/${encodeURIComponent(userId)}`;
        console.log(`📨 Fetching from: ${url}`);
        
        const response = await fetch(url);
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error(`❌ API Error (${response.status}):`, errorText);
            showToast(`Failed to load messages: ${response.status}`, 'error');
            return;
        }
        
        const messages = await response.json();
        console.log(`📨 Received ${messages.length} message(s) for ${userId}`, messages);
        
        const messagesList = document.getElementById('messagesList');
        if (!messagesList) {
            console.error('❌ messagesList element not found');
            return;
        }
        
        if (!messages || messages.length === 0) {
            messagesList.innerHTML = '<div class="empty-state">No messages yet</div>';
            lastLineMessageCount = 0;
            lastLineMessageIds.clear();
            console.log(`ℹ️  No messages found for ${userId}`);
            return;
        }

        // Check if we have new messages
        const currentMessageIds = new Set(messages.map(m => m.id));
        const existingMessages = messagesList.querySelectorAll('.message');
        const existingIds = new Set(Array.from(existingMessages).map(el => el.getAttribute('data-message-id')));
        
        // If first load, switching conversations, or force reload, render all messages
        if (forceFullReload || lastLineMessageCount === 0 || existingIds.size === 0) {
            messagesList.innerHTML = messages.map(msg => {
                const time = formatTime(msg.timestamp);
                const date = formatDate(msg.timestamp);
                const direction = msg.direction;
                const attachmentsHtml = renderAttachments(msg.attachments || []);
                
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
            
            lastLineMessageCount = messages.length;
            lastLineMessageIds = currentMessageIds;
            
            console.log(`✅ Rendered ${messages.length} message(s) in UI`);
            
            setTimeout(() => {
                messagesList.scrollTop = messagesList.scrollHeight;
            }, 100);
        } else {
            // Only add new messages that don't exist (incremental update - no flickering)
            const newMessages = messages.filter(msg => !existingIds.has(msg.id));
            
            if (newMessages.length > 0) {
                // Preserve scroll position
                const wasScrolledToBottom = messagesList.scrollHeight - messagesList.scrollTop <= messagesList.clientHeight + 100;
                
                const newMessagesHTML = newMessages.map(msg => {
                    const time = formatTime(msg.timestamp);
                    const date = formatDate(msg.timestamp);
                    const direction = msg.direction;
                    const attachmentsHtml = renderAttachments(msg.attachments || []);
                    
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
                lastLineMessageCount = messages.length;
                lastLineMessageIds = currentMessageIds;
                
                console.log(`✅ Added ${newMessages.length} new message(s) incrementally (no flickering)`);
                
                // Only auto-scroll if user was at bottom
                if (wasScrolledToBottom) {
                    setTimeout(() => {
                        messagesList.scrollTop = messagesList.scrollHeight;
                    }, 100);
                }
            }
        }
    } catch (error) {
        console.error('❌ Error loading messages:', error);
        showToast('Failed to load messages. Check console for details.', 'error');
        const messagesList = document.getElementById('messagesList');
        if (messagesList) {
            messagesList.innerHTML = '<div class="empty-state">Error loading messages</div>';
        }
    }
}

function renderAttachments(attachments) {
    if (!attachments || attachments.length === 0) return '';
    
    return attachments.map(att => {
        if (att.mediaType === 'image' || (att.contentType && att.contentType.startsWith('image/'))) {
            return `
                <div class="attachment attachment-image">
                    <img src="${att.url}" alt="${att.filename || 'Image'}" onclick="showImageModal('${att.url}')" />
                    <div class="attachment-info">
                        <span>📷 ${att.filename || 'Image'}</span>
                    </div>
                </div>
            `;
        } else {
            return `
                <div class="attachment">
                    <a href="${att.url}" target="_blank" class="attachment-link">
                        📎 ${att.filename || 'Attachment'}
                    </a>
                </div>
            `;
        }
    }).join('');
}

async function sendMessageFromInput() {
    const input = document.getElementById('messageInput');
    const message = input.value.trim();
    
    if (!message && !selectedFile) {
        showToast('Please enter a message or select a file', 'error');
        return;
    }
    
    if (!currentUserId) {
        showToast('Please select a conversation first', 'error');
        return;
    }

    if (selectedFile) {
        await uploadAndSendImage(currentUserId, message);
    } else {
        await sendMessage(currentUserId, message);
    }
    input.value = '';
    clearFilePreview();
}

async function sendNewMessage() {
    const userId = document.getElementById('defaultUserIdInput').value.trim();
    const message = document.getElementById('defaultMessageInput').value.trim();

    if (!userId) {
        showToast('Please enter a LINE User ID', 'error');
        return;
    }

    if (!message) {
        showToast('Please enter a message', 'error');
        return;
    }

    await sendMessage(userId, message);
    document.getElementById('defaultMessageInput').value = '';
    await selectConversation(userId);
    loadConversations();
}

async function sendMessage(userId, message) {
    try {
        console.log(`📤 Sending message to ${userId}: ${message}`);
        showLoading();
        const response = await fetch(`${API_BASE}/line/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: userId, message }),
        });
        
        const result = await response.json();
        console.log(`📤 Send response:`, result);
        
        if (!response.ok) {
            throw new Error(result.message || 'Failed to send message');
        }
        
        if (result.warning) {
            console.warn('⚠️  Warning:', result.warning);
            showToast(`Message sent but ${result.warning}`, 'warning');
        } else {
            showToast('Message sent!', 'success');
        }
        
        // Don't reload messages here - WebSocket newMessage event will handle it
        // This prevents duplicate messages in the UI
        // Only reload conversations to update last message preview
        loadConversations();
        
        // Fallback: If WebSocket doesn't fire within 2 seconds, check for new messages incrementally
        setTimeout(async () => {
            if (currentUserId === userId) {
                const messagesList = document.getElementById('messagesList');
                // Use database message ID (matches WebSocket event) for duplicate check
                const dbMessageId = result.dbMessageId || result.messageId;
                if (dbMessageId) {
                    const existingMessage = messagesList?.querySelector(`[data-message-id="${dbMessageId}"]`);
                    if (!existingMessage) {
                        console.log('⚠️  WebSocket didn\'t add message, checking for new messages incrementally');
                        // Use incremental update to avoid flickering
                        await loadMessages(userId, false);
                    } else {
                        console.log('✅ Message already in UI (from WebSocket), skipping reload');
                    }
                }
            }
        }, 2000);
    } catch (error) {
        console.error('❌ Error sending message:', error);
        showToast(`Failed to send message: ${error.message}`, 'error');
    } finally {
        hideLoading();
    }
}

async function handleNewMessageForm(e) {
    e.preventDefault();
    const userId = document.getElementById('newMessageUserIdInput').value.trim();
    const message = document.getElementById('newMessageTextInput').value.trim();

    if (!userId || !message) {
        showToast('Please fill in all fields', 'error');
        return;
    }

    await sendMessage(userId, message);
    document.getElementById('newMessageModal').style.display = 'none';
    document.getElementById('newMessageForm').reset();
    await selectConversation(userId);
}

async function handleSendImage(e) {
    e.preventDefault();
    const userId = document.getElementById('imageUserIdInput').value.trim();
    const imageUrl = document.getElementById('imageUrlInput').value.trim();
    const previewUrl = document.getElementById('previewUrlInput').value.trim();

    if (!userId || !imageUrl) {
        showToast('Please fill in User ID and Image URL', 'error');
        return;
    }

    try {
        showLoading();
        const response = await fetch(`${API_BASE}/line/send-image`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: userId, imageUrl, previewUrl: previewUrl || undefined }),
        });
        
        if (!response.ok) throw new Error('Failed to send image');
        
        showToast('Image sent!', 'success');
        document.getElementById('sendImageModal').style.display = 'none';
        document.getElementById('sendImageForm').reset();
        await selectConversation(userId);
    } catch (error) {
        console.error('Error sending image:', error);
        showToast('Failed to send image', 'error');
    } finally {
        hideLoading();
    }
}

async function handleSendButtons(e) {
    e.preventDefault();
    const userId = document.getElementById('buttonsUserIdInput').value.trim();
    const message = document.getElementById('buttonsMessageInput').value.trim();
    
    if (!userId || !message) {
        showToast('Please fill in User ID and Message', 'error');
        return;
    }

    const buttonFields = document.querySelectorAll('.button-field');
    if (buttonFields.length === 0) {
        showToast('Please add at least one button', 'error');
        return;
    }

    const actions = Array.from(buttonFields).map((field, index) => {
        const type = field.querySelector('select').value;
        const label = field.querySelector(`input[name^="buttonLabel"]`).value;
        const text = field.querySelector(`input[name^="buttonText"]`)?.value || '';
        const uri = field.querySelector(`input[name^="buttonUri"]`)?.value || '';
        const data = field.querySelector(`input[name^="buttonData"]`)?.value || '';
        
        return {
            type,
            label,
            text: type === 'message' ? text : undefined,
            uri: type === 'uri' ? uri : undefined,
            data: type === 'postback' ? data : undefined,
        };
    });

    try {
        showLoading();
        const response = await fetch(`${API_BASE}/line/send-buttons`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: userId, message, actions }),
        });
        
        if (!response.ok) throw new Error('Failed to send buttons');
        
        showToast('Buttons sent!', 'success');
        document.getElementById('sendButtonsModal').style.display = 'none';
        document.getElementById('sendButtonsForm').reset();
        document.getElementById('buttonsList').innerHTML = '';
        buttonCount = 0;
        await selectConversation(userId);
    } catch (error) {
        console.error('Error sending buttons:', error);
        showToast('Failed to send buttons', 'error');
    } finally {
        hideLoading();
    }
}

async function uploadAndSendImage(userId, caption) {
    try {
        showLoading();
        const formData = new FormData();
        formData.append('file', selectedFile);
        
        const uploadResponse = await fetch(`${API_BASE}/whatsapp/upload`, {
            method: 'POST',
            body: formData,
        });
        
        if (!uploadResponse.ok) throw new Error('Upload failed');
        
        const { url } = await uploadResponse.json();
        
        const sendResponse = await fetch(`${API_BASE}/line/send-image`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to: userId, imageUrl: url, previewUrl: url }),
        });
        
        if (!sendResponse.ok) throw new Error('Send failed');
        
        showToast('Image sent!', 'success');
        clearFilePreview();
        // Use incremental update to avoid flickering
        await loadMessages(userId, false);
        loadConversations();
    } catch (error) {
        console.error('Error uploading and sending image:', error);
        showToast('Failed to send image', 'error');
    } finally {
        hideLoading();
    }
}

function handleFileSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    
    if (!file.type.startsWith('image/')) {
        showToast('Please select an image file', 'error');
        return;
    }
    
    selectedFile = file;
    showFilePreview(file);
}

function showFilePreview(file) {
    const preview = document.getElementById('filePreview');
    const reader = new FileReader();
    
    reader.onload = (e) => {
        preview.innerHTML = `
            <div class="file-preview-item">
                <img src="${e.target.result}" alt="Preview" style="max-width: 100px; max-height: 100px; border-radius: 8px;">
                <span>${file.name}</span>
                <button type="button" onclick="clearFilePreview()" class="btn btn-sm btn-danger">×</button>
            </div>
        `;
        preview.style.display = 'flex';
    };
    
    reader.readAsDataURL(file);
}

function clearFilePreview() {
    selectedFile = null;
    document.getElementById('fileInput').value = '';
    document.getElementById('filePreview').style.display = 'none';
    document.getElementById('filePreview').innerHTML = '';
}

function showImageModal(url) {
    document.getElementById('imageModalContent').src = url;
    document.getElementById('imageModal').style.display = 'flex';
}

function closeImageModal() {
    document.getElementById('imageModal').style.display = 'none';
}

async function clearConversation() {
    if (!currentUserId) return;
    if (!confirm(`Clear all messages for this conversation?`)) return;
    
    try {
        showLoading();
        await fetch(`${API_BASE}/line/messages/${encodeURIComponent(currentUserId)}`, {
            method: 'DELETE',
        });
        showToast('Conversation cleared', 'success');
        await loadMessages(currentUserId);
    } catch (error) {
        console.error('Error clearing conversation:', error);
        showToast('Failed to clear conversation', 'error');
    } finally {
        hideLoading();
    }
}

async function deleteConversation() {
    if (!currentUserId) return;
    if (!confirm(`Delete this conversation? This action cannot be undone.`)) return;
    
    try {
        showLoading();
        await fetch(`${API_BASE}/line/messages/${encodeURIComponent(currentUserId)}`, {
            method: 'DELETE',
        });
        showToast('Conversation deleted', 'success');
        currentUserId = null;
        document.getElementById('noSelection').style.display = 'block';
        document.getElementById('messagesContainer').style.display = 'none';
        loadConversations();
    } catch (error) {
        console.error('Error deleting conversation:', error);
        showToast('Failed to delete conversation', 'error');
    } finally {
        hideLoading();
    }
}

async function clearAllMessages() {
    if (!confirm('Clear all messages from all conversations?')) return;
    showToast('Feature coming soon', 'info');
}

function handleSearch() {
    loadConversations();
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
        loadConversations();
        if (currentUserId) {
            loadMessages(currentUserId, false);
        }
    }, 30000); // Refresh every 30 seconds (reduced frequency, only as fallback)
}

function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeImageModal();
            document.getElementById('newMessageModal').style.display = 'none';
            document.getElementById('sendImageModal').style.display = 'none';
            document.getElementById('sendButtonsModal').style.display = 'none';
        }
    });
}

function initializeEmojiPicker() {
    const emojis = ['😀', '😃', '😄', '😁', '😅', '😂', '🤣', '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘', '😗', '😙', '😚', '😋', '😛', '😝', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '☹️', '😣', '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰', '😥', '😓', '🤗', '🤔', '🤭', '🤫', '🤥', '😶', '😐', '😑', '😬', '🙄', '😯', '😦', '😧', '😮', '😲', '🥱', '😴', '🤤', '😪', '😵', '🤐', '🥴', '🤢', '🤮', '🤧', '😷', '🤒', '🤕'];
    
    const pickerContent = document.getElementById('emojiPickerContent');
    if (pickerContent) {
        pickerContent.innerHTML = emojis.map(emoji => 
            `<span class="emoji-item" onclick="insertEmoji('${emoji}')">${emoji}</span>`
        ).join('');
    }
}

function toggleEmojiPicker() {
    const picker = document.getElementById('emojiPicker');
    picker.style.display = picker.style.display === 'none' ? 'block' : 'none';
}

function toggleEmojiPickerForTextarea(textareaId) {
    const textarea = document.getElementById(textareaId);
    const picker = document.getElementById('emojiPicker');
    
    if (picker.style.display === 'none') {
        picker.style.display = 'block';
        picker.dataset.targetTextarea = textareaId;
    } else {
        picker.style.display = 'none';
    }
}

function insertEmoji(emoji) {
    const picker = document.getElementById('emojiPicker');
    const targetId = picker.dataset.targetTextarea || 'messageInput';
    const target = document.getElementById(targetId);
    
    if (target) {
        const start = target.selectionStart;
        const end = target.selectionEnd;
        const text = target.value;
        target.value = text.substring(0, start) + emoji + text.substring(end);
        target.selectionStart = target.selectionEnd = start + emoji.length;
        target.focus();
    }
    
    toggleEmojiPicker();
}

function formatTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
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
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function updateStatus(status) {
    const indicator = document.getElementById('status');
    if (indicator) {
        indicator.className = `status-indicator ${status}`;
    }
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    
    setTimeout(() => {
        toast.classList.add('toast-exit');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

function showLoading() {
    document.getElementById('loadingOverlay').style.display = 'flex';
}

function hideLoading() {
    document.getElementById('loadingOverlay').style.display = 'none';
}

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

