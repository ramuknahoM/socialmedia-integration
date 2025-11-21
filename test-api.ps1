# Quick API Testing Script for Windows PowerShell
# Usage: .\test-api.ps1

$baseUrl = "http://localhost:3000"

Write-Host "`n🧪 Testing Integrations Social API" -ForegroundColor Cyan
Write-Host "=====================================`n" -ForegroundColor Cyan

# Test 1: Root Endpoint
Write-Host "1️⃣  Testing GET /" -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "$baseUrl/" -UseBasicParsing
    Write-Host "   ✅ Status: $($response.StatusCode)" -ForegroundColor Green
    Write-Host "   Response: $($response.Content)" -ForegroundColor Gray
} catch {
    Write-Host "   ❌ Error: $($_.Exception.Message)" -ForegroundColor Red
}

# Test 2: API Test Endpoint
Write-Host "`n2️⃣  Testing GET /api/test" -ForegroundColor Yellow
try {
    $response = Invoke-RestMethod -Uri "$baseUrl/api/test"
    Write-Host "   ✅ Status: Success" -ForegroundColor Green
    Write-Host "   Response: $($response | ConvertTo-Json -Compress)" -ForegroundColor Gray
} catch {
    Write-Host "   ❌ Error: $($_.Exception.Message)" -ForegroundColor Red
}

# Test 3: Health Check
Write-Host "`n3️⃣  Testing GET /healthcheck" -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "$baseUrl/healthcheck" -UseBasicParsing
    Write-Host "   ✅ Status: $($response.StatusCode)" -ForegroundColor Green
    Write-Host "   Response: $($response.Content)" -ForegroundColor Gray
} catch {
    Write-Host "   ❌ Error: $($_.Exception.Message)" -ForegroundColor Red
}

# Test 4: Swagger UI
Write-Host "`n4️⃣  Testing Swagger UI" -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "$baseUrl/api" -UseBasicParsing
    Write-Host "   ✅ Swagger UI is accessible" -ForegroundColor Green
    Write-Host "   📚 Open in browser: $baseUrl/api" -ForegroundColor Cyan
} catch {
    Write-Host "   ❌ Error: $($_.Exception.Message)" -ForegroundColor Red
}

# Test 5: Swagger JSON
Write-Host "`n5️⃣  Testing Swagger JSON" -ForegroundColor Yellow
try {
    $response = Invoke-RestMethod -Uri "$baseUrl/api-json"
    Write-Host "   ✅ Swagger JSON is accessible" -ForegroundColor Green
    Write-Host "   📄 JSON available at: $baseUrl/api-json" -ForegroundColor Cyan
} catch {
    Write-Host "   ❌ Error: $($_.Exception.Message)" -ForegroundColor Red
}

# Test 6: WhatsApp Send (Validation Test)
Write-Host "`n6️⃣  Testing POST /whatsapp/send (Validation)" -ForegroundColor Yellow
$body = @{
    to = "+917418288117"
    message = "Test message from PowerShell"
} | ConvertTo-Json

try {
    $response = Invoke-RestMethod -Uri "$baseUrl/whatsapp/send" -Method Post -Body $body -ContentType "application/json"
    Write-Host "   ✅ Message sent successfully" -ForegroundColor Green
    Write-Host "   Response: $($response | ConvertTo-Json -Compress)" -ForegroundColor Gray
} catch {
    $errorDetails = $_.ErrorDetails.Message | ConvertFrom-Json
    Write-Host "   ⚠️  Status: $($_.Exception.Response.StatusCode.value__)" -ForegroundColor Yellow
    Write-Host "   Error: $($errorDetails.message)" -ForegroundColor Red
}

# Test 7: Invalid Phone Number (Validation Test)
Write-Host "`n7️⃣  Testing POST /whatsapp/send (Invalid Phone - Should Fail)" -ForegroundColor Yellow
$invalidBody = @{
    to = "invalid"
    message = "Test"
} | ConvertTo-Json

try {
    $response = Invoke-RestMethod -Uri "$baseUrl/whatsapp/send" -Method Post -Body $invalidBody -ContentType "application/json"
    Write-Host "   ❌ Validation failed - should have rejected invalid phone" -ForegroundColor Red
} catch {
    $errorDetails = $_.ErrorDetails.Message | ConvertFrom-Json
    Write-Host "   ✅ Validation working correctly" -ForegroundColor Green
    Write-Host "   Error: $($errorDetails.message)" -ForegroundColor Gray
}

Write-Host "`n✨ Testing Complete!`n" -ForegroundColor Cyan
Write-Host "💡 Tip: Use Swagger UI at $baseUrl/api for interactive testing" -ForegroundColor Yellow

