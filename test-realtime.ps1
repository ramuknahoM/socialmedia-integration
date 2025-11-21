# Real-time WhatsApp Testing Script
# This script helps you test WhatsApp messages in real-time
# Usage: .\test-realtime.ps1

$baseUrl = "http://localhost:3000"

Write-Host "`n🚀 Real-Time WhatsApp Testing" -ForegroundColor Cyan
Write-Host "============================`n" -ForegroundColor Cyan

Write-Host "📋 Setup Instructions:" -ForegroundColor Yellow
Write-Host "1. Make sure your server is running (npm run start:dev)" -ForegroundColor White
Write-Host "2. Set up ngrok: ngrok http 3000" -ForegroundColor White
Write-Host "3. Copy the ngrok URL (e.g., https://xxxx.ngrok.io)" -ForegroundColor White
Write-Host "4. Configure Twilio webhook: https://xxxx.ngrok.io/whatsapp/incoming" -ForegroundColor White
Write-Host "5. Join Twilio WhatsApp sandbox with your phone number`n" -ForegroundColor White

Write-Host "Press Enter to continue or Ctrl+C to exit..." -ForegroundColor Gray
$null = Read-Host

# Function to send a message
function Send-Message {
    param(
        [string]$to,
        [string]$message
    )
    
    Write-Host "`n📤 Sending message..." -ForegroundColor Yellow
    Write-Host "To: $to" -ForegroundColor Gray
    Write-Host "Message: $message" -ForegroundColor Gray
    
    $body = @{
        to = $to
        message = $message
    } | ConvertTo-Json
    
    try {
        $response = Invoke-RestMethod -Uri "$baseUrl/whatsapp/send" -Method Post -Body $body -ContentType "application/json"
        Write-Host "✅ Message sent successfully!" -ForegroundColor Green
        Write-Host "Message SID: $($response.messageSid)" -ForegroundColor Gray
        Write-Host "`n💡 Check your WhatsApp and server console for confirmation`n" -ForegroundColor Cyan
        return $response
    } catch {
        $errorDetails = $_.ErrorDetails.Message | ConvertFrom-Json
        Write-Host "❌ Error: $($errorDetails.message)" -ForegroundColor Red
        return $null
    }
}

# Function to send template message
function Send-TemplateMessage {
    param(
        [string]$to,
        [string]$contentSid,
        [hashtable]$variables
    )
    
    Write-Host "`n📤 Sending template message..." -ForegroundColor Yellow
    Write-Host "To: $to" -ForegroundColor Gray
    Write-Host "Content SID: $contentSid" -ForegroundColor Gray
    Write-Host "Variables: $($variables | ConvertTo-Json)" -ForegroundColor Gray
    
    $body = @{
        to = $to
        contentSid = $contentSid
        contentVariables = $variables
    } | ConvertTo-Json
    
    try {
        $response = Invoke-RestMethod -Uri "$baseUrl/whatsapp/send-template" -Method Post -Body $body -ContentType "application/json"
        Write-Host "✅ Template message sent successfully!" -ForegroundColor Green
        Write-Host "Message SID: $($response.messageSid)" -ForegroundColor Gray
        Write-Host "`n💡 Check your WhatsApp and server console for confirmation`n" -ForegroundColor Cyan
        return $response
    } catch {
        $errorDetails = $_.ErrorDetails.Message | ConvertFrom-Json
        Write-Host "❌ Error: $($errorDetails.message)" -ForegroundColor Red
        return $null
    }
}

# Interactive menu
while ($true) {
    Write-Host "`n" + "="*50 -ForegroundColor Cyan
    Write-Host "Real-Time Testing Menu" -ForegroundColor Cyan
    Write-Host "="*50 -ForegroundColor Cyan
    Write-Host "1. Send WhatsApp Message" -ForegroundColor White
    Write-Host "2. Send Template Message" -ForegroundColor White
    Write-Host "3. Test Health Check" -ForegroundColor White
    Write-Host "4. View Server Status" -ForegroundColor White
    Write-Host "5. Exit" -ForegroundColor White
    Write-Host ""
    
    $choice = Read-Host "Select an option (1-5)"
    
    switch ($choice) {
        "1" {
            Write-Host "`n📱 Send WhatsApp Message" -ForegroundColor Yellow
            $to = Read-Host "Enter phone number (e.g., +917418288117)"
            $message = Read-Host "Enter message"
            
            if ($to -and $message) {
                Send-Message -to $to -message $message
            } else {
                Write-Host "❌ Phone number and message are required" -ForegroundColor Red
            }
        }
        "2" {
            Write-Host "`n📱 Send Template Message" -ForegroundColor Yellow
            $to = Read-Host "Enter phone number (e.g., +917418288117)"
            $contentSid = Read-Host "Enter Content SID (e.g., HXb5b62575e6e4ff6129ad7c8efe1f983e)"
            Write-Host "Enter template variables (press Enter after each, empty to finish):" -ForegroundColor Gray
            $variables = @{}
            while ($true) {
                $key = Read-Host "Variable key (or press Enter to finish)"
                if ([string]::IsNullOrWhiteSpace($key)) { break }
                $value = Read-Host "Variable value"
                $variables[$key] = $value
            }
            
            if ($to -and $contentSid) {
                Send-TemplateMessage -to $to -contentSid $contentSid -variables $variables
            } else {
                Write-Host "❌ Phone number and Content SID are required" -ForegroundColor Red
            }
        }
        "3" {
            Write-Host "`n🏥 Testing Health Check..." -ForegroundColor Yellow
            try {
                $response = Invoke-WebRequest -Uri "$baseUrl/healthcheck" -UseBasicParsing
                Write-Host "✅ Server is healthy" -ForegroundColor Green
                Write-Host "Response: $($response.Content)" -ForegroundColor Gray
            } catch {
                Write-Host "❌ Server is not responding" -ForegroundColor Red
            }
        }
        "4" {
            Write-Host "`n📊 Server Status" -ForegroundColor Yellow
            try {
                $response = Invoke-RestMethod -Uri "$baseUrl/api/test"
                Write-Host "✅ Server is running" -ForegroundColor Green
                Write-Host "Status: $($response.status)" -ForegroundColor Gray
                Write-Host "Environment: $($response.data.environment)" -ForegroundColor Gray
                Write-Host "Version: $($response.data.version)" -ForegroundColor Gray
                Write-Host "`n💡 Monitor your server console for incoming messages!" -ForegroundColor Cyan
            } catch {
                Write-Host "❌ Server is not responding" -ForegroundColor Red
                Write-Host "Make sure the server is running: npm run start:dev" -ForegroundColor Yellow
            }
        }
        "5" {
            Write-Host "`n👋 Goodbye!" -ForegroundColor Cyan
            exit
        }
        default {
            Write-Host "❌ Invalid option. Please select 1-5." -ForegroundColor Red
        }
    }
}

