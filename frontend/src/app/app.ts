import { afterNextRender, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { startMotionEffects } from './core/motion';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
export class App {
  constructor() {
    // เปิดลูกเล่นการเคลื่อนไหวหลังหน้าเว็บแสดงผลครั้งแรก
    afterNextRender(() => startMotionEffects());
  }
}
