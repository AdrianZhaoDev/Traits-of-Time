import type { GamePlatform } from './platform';
import { ink } from './ui';

/** Draws the approved A red megaphone graphic in a 320x188 local coordinate space. */
export function drawMegaphoneGraphic(context: CanvasRenderingContext2D): void {
  context.fillStyle = ink.sun;
  context.beginPath();
  context.arc(232, 94, 84, 0, Math.PI * 2);
  context.fill();

  context.save();
  context.translate(195, 92);
  context.rotate(-8 * Math.PI / 180);
  context.translate(-115, -82);
  context.lineWidth = 4;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.strokeStyle = ink.text;

  context.fillStyle = ink.surface;
  context.beginPath();
  context.moveTo(78, 96);
  context.lineTo(89, 143);
  context.lineTo(115, 137);
  context.lineTo(109, 102);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = ink.accent;
  context.beginPath();
  context.moveTo(32, 55);
  context.lineTo(76, 53);
  context.lineTo(158, 21);
  context.lineTo(158, 120);
  context.lineTo(76, 93);
  context.lineTo(32, 91);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = ink.surface;
  context.fillRect(34, 57, 41, 34);
  context.strokeRect(34, 57, 41, 34);
  context.beginPath();
  context.moveTo(75, 54);
  context.lineTo(75, 94);
  context.stroke();

  context.fillStyle = ink.accent;
  context.beginPath();
  context.moveTo(181, 70);
  context.bezierCurveTo(181, 98.17, 172.05, 121, 161, 121);
  context.bezierCurveTo(149.95, 121, 141, 98.17, 141, 70);
  context.bezierCurveTo(141, 41.83, 149.95, 19, 161, 19);
  context.bezierCurveTo(172.05, 19, 181, 41.83, 181, 70);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = ink.text;
  context.beginPath();
  context.moveTo(174, 70);
  context.bezierCurveTo(174, 88.78, 169.52, 104, 164, 104);
  context.bezierCurveTo(158.48, 104, 154, 88.78, 154, 70);
  context.bezierCurveTo(154, 51.22, 158.48, 36, 164, 36);
  context.bezierCurveTo(169.52, 36, 174, 51.22, 174, 70);
  context.closePath();
  context.fill();

  context.fillStyle = ink.sun;
  context.fillRect(15, 67, 15, 15);
  context.strokeRect(15, 67, 15, 15);
  context.beginPath();
  context.moveTo(194, 41);
  context.lineTo(211, 29);
  context.moveTo(198, 66);
  context.lineTo(220, 64);
  context.moveTo(193, 90);
  context.lineTo(212, 103);
  context.stroke();

  context.strokeStyle = ink.accent;
  context.beginPath();
  context.moveTo(21, 28);
  context.lineTo(14, 19);
  context.moveTo(59, 32);
  context.lineTo(61, 18);
  context.stroke();
  context.restore();
}

/** Code-drawn adaptation of the approved simple A concept; no image model or external asset. */
export class HomeBackdrop {
  private readonly canvas: HTMLCanvasElement;

  constructor(platform: GamePlatform) {
    this.canvas = platform.createCanvas();
    // Four samples per concept unit retain smooth outlines at the intended mobile display size.
    this.canvas.width = 1280;
    this.canvas.height = 752;
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('无法创建首页插图画布。');
    context.scale(4, 4);
    drawMegaphoneGraphic(context);
  }

  draw(context: CanvasRenderingContext2D, left: number, top: number, width: number, height: number): void {
    if (width <= 0 || height <= 0 || this.canvas.width === 0) return;
    const scale = Math.min(width / this.canvas.width, height / this.canvas.height);
    const drawWidth = this.canvas.width * scale;
    const drawHeight = this.canvas.height * scale;
    context.save();
    context.imageSmoothingEnabled = true;
    context.drawImage(this.canvas, left + width - drawWidth, top + (height - drawHeight) / 2, drawWidth, drawHeight);
    context.restore();
  }

  dispose(): void {
    this.canvas.width = this.canvas.height = 0;
  }
}
