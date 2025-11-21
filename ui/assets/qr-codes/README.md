# QR Code Images

Place your QR code images in this folder.

## Usage

1. Add your QR code image files here (e.g., `qr-code.png`, `whatsapp-qr.jpg`)
2. The default filename is `qr-code.png` - if you use a different filename, update it in `ui/app.js` line 1485:
   ```javascript
   const defaultQrCodePath = '/ui/assets/qr-codes/your-filename.png';
   ```

## File Path

- **Folder Location:** `ui/assets/qr-codes/`
- **Web URL:** `/ui/assets/qr-codes/qr-code.png`
- **Example:** If you add `my-qr.png`, access it at `/ui/assets/qr-codes/my-qr.png`

## Supported Formats

- PNG (.png)
- JPEG (.jpg, .jpeg)
- GIF (.gif)
- WebP (.webp)
- SVG (.svg)

## Example Files

- `qr-code.png` - Default QR code (used by default)
- `whatsapp-qr.png` - Alternative QR code
- `backup-qr.jpg` - Backup QR code

## Notes

- Image files should be square (e.g., 500x500px, 1000x1000px) for best display
- Recommended size: 500x500px to 1000x1000px
- The modal will automatically resize the image to fit

