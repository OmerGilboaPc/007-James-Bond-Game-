// Keyboard + mouse (pointer lock with drag fallback) + gamepad.
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.mouse = { dx: 0, dy: 0, left: false, right: false, leftPressed: false };
    this.locked = false;
    this.dragLook = false;
    this.enabled = false;
    this.sens = 0.0022;
    this.pad = null;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.left = this.mouse.right = false; });

    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (!this.locked) this.requestLock();
      if (e.button === 0) { this.mouse.left = true; this.mouse.leftPressed = true; }
      if (e.button === 2) this.mouse.right = true;
      this.dragging = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
      this.dragging = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (this.locked || this.dragging) {
        this.mouse.dx += e.movementX || 0;
        this.mouse.dy += e.movementY || 0;
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      this.onLockChange?.(this.locked);
    });
    document.addEventListener('pointerlockerror', () => { this.dragLook = true; });
    window.addEventListener('gamepadconnected', (e) => { this.pad = e.gamepad.index; });
  }

  requestLock() {
    try {
      const p = this.canvas.requestPointerLock?.({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { try { this.canvas.requestPointerLock(); } catch (e) { this.dragLook = true; } });
    } catch (e) { this.dragLook = true; }
  }

  exitLock() { if (document.pointerLockElement) document.exitPointerLock(); }

  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }

  readPad() {
    if (this.pad === null || !navigator.getGamepads) return null;
    const gp = navigator.getGamepads()[this.pad];
    if (!gp) return null;
    const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
    return {
      lx: dz(gp.axes[0]), ly: dz(gp.axes[1]), rx: dz(gp.axes[2]), ry: dz(gp.axes[3]),
      a: gp.buttons[0]?.pressed, b: gp.buttons[1]?.pressed, x: gp.buttons[2]?.pressed, y: gp.buttons[3]?.pressed,
      lt: gp.buttons[6]?.value || 0, rt: gp.buttons[7]?.value || 0, lb: gp.buttons[4]?.pressed,
      start: gp.buttons[9]?.pressed, r3: gp.buttons[11]?.pressed,
    };
  }

  // Aggregate into a game-friendly frame state.
  frame() {
    const pad = this.readPad();
    const f = {
      moveX: (this.down('KeyD') || this.down('ArrowRight') ? 1 : 0) - (this.down('KeyA') || this.down('ArrowLeft') ? 1 : 0),
      moveY: (this.down('KeyW') || this.down('ArrowUp') ? 1 : 0) - (this.down('KeyS') || this.down('ArrowDown') ? 1 : 0),
      lookX: this.mouse.dx * this.sens,
      lookY: this.mouse.dy * this.sens,
      sprint: this.down('ShiftLeft') || this.down('ShiftRight'),
      jump: this.hit('Space'),
      jumpHeld: this.down('Space'),
      fire: this.mouse.left,
      firePressed: this.mouse.leftPressed,
      aim: this.mouse.right || this.down('KeyQ'),
      reload: this.hit('KeyR'),
      enter: this.hit('KeyF'),
      interact: this.down('KeyE'),
      crouch: this.hit('KeyC') || this.hit('ControlLeft'),
      time: this.hit('KeyT'),
      hud: this.hit('KeyH'),
      cine: this.hit('KeyV'),
      pause: this.hit('Escape') || this.hit('KeyP'),
      pad: !!pad,
    };
    if (pad) {
      f.moveX = f.moveX || pad.lx; f.moveY = f.moveY || -pad.ly;
      f.lookX += pad.rx * 0.05; f.lookY += pad.ry * 0.035;
      f.fire = f.fire || pad.rt > 0.5; f.aim = f.aim || pad.lt > 0.5;
      f.sprint = f.sprint || pad.lb;
      if (pad.a && !this._pa) f.jump = true;
      if (pad.y && !this._py) f.enter = true;
      if (pad.x && !this._px) f.reload = true;
      f.interact = f.interact || pad.b;
      const rtDown = pad.rt > 0.5;
      if (rtDown && !this._prt) f.firePressed = true;
      if (pad.start && !this._pst) f.pause = true;
      if (pad.r3 && !this._pr3) f.crouch = true;
      this._pa = pad.a; this._py = pad.y; this._px = pad.x; this._prt = rtDown; this._pst = pad.start; this._pr3 = pad.r3;
      f.throttle = pad.rt; f.brake = pad.lt;
    }
    this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.leftPressed = false;
    this.pressed.clear();
    return f;
  }
}
