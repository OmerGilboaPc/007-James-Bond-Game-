import * as THREE from 'three';
import { CASINO, VILLA_INFO, MARINA } from '../world/city.js';
import { VILLA } from '../world/layout.js';
import { audio } from '../core/audio.js';

// Operation KESTREL — an original story.
export class Mission {
  constructor(game) {
    this.game = game;
    this.step = -1;
    this.t = 0;
    this.hackT = 0;
    this.checkpoint = null;
    this.startTime = 0;
    this.done = false;
    this.steps = [
      {
        id: 'casino',
        text: 'Meet your contact at the Grand Casino',
        target: () => CASINO.entrance,
        radius: 5,
        enter: () => {
          this.game.hud.say([
            ['Handler', 'Calder, welcome to Port Céleste. Lucien Varga\'s people hijacked the KESTREL guidance drive outside Marseille.', 6],
            ['Handler', 'Our contact is waiting at the Grand Casino. Varga moves the drive at dawn — we don\'t have long.', 5.5],
          ]);
        },
      },
      {
        id: 'contact',
        text: 'Listen to your contact',
        target: () => null,
        enter: () => {
          const g = this.game;
          g.cutscene('contact');
          g.hud.say([
            ['Isabeau', 'You\'re late, Mr. Calder. Varga left the tables an hour ago.', 4],
            ['Calder', 'Then I\'ll pay him a visit at home.', 3],
            ['Isabeau', 'His villa sits on the ridge above the Route des Crêtes. The drive is in the safe in his study.', 5.5],
            ['Isabeau', 'Your car is waiting on the Boulevard. Do try to bring it back in one piece.', 4.5],
          ]);
        },
        update: () => !this.game.hud.talking,
        exit: () => this.game.endCutscene(),
      },
      {
        id: 'car',
        text: 'Get to your car on the Boulevard',
        target: () => this.game.heroCar.pos,
        radius: 0,
        update: () => this.game.player.car === this.game.heroCar,
      },
      {
        id: 'drive',
        text: 'Drive to Varga\'s villa in the hills',
        target: () => VILLA_INFO.gate,
        radius: 16,
        enter: () => {
          this.game.hud.say([['Handler', 'Take the coast road east, then climb the Route des Crêtes. Varga keeps a private security detail — expect company.', 6]]);
          this.game.spawnVillaGuards();
        },
      },
      {
        id: 'infiltrate',
        text: 'Infiltrate the villa and find Varga\'s study',
        target: () => VILLA_INFO.safe,
        radius: 2.2,
        enter: () => {
          this.checkpoint = { pos: VILLA_INFO.gate.clone(), facing: Math.PI / 2 };
          this.game.hud.notify('CHECKPOINT', 'The Villa Varga', 3);
          this.game.hud.say([['Handler', 'Stay low and keep to the shadows. Suppressed shots won\'t carry far — but bodies will be noticed.', 5]]);
          audio.targetIntensity = 0.25;
        },
        update: (dt) => {
          const d = this.game.player.pos.distanceTo(VILLA_INFO.safe);
          return d < 2.2;
        },
      },
      {
        id: 'safe',
        text: 'Crack the safe',
        target: () => VILLA_INFO.safe,
        enter: () => { this.hackT = 0; },
        update: (dt) => {
          const g = this.game;
          const near = g.player.pos.distanceTo(VILLA_INFO.safe) < 2.6 && !g.player.car;
          g.hud.setPrompt(near ? '<kbd>E</kbd> Hold to crack the safe' : '');
          if (near && g.inputState?.interact) {
            this.hackT += dt / 3.2;
            if (Math.floor(this.hackT * 10) !== Math.floor((this.hackT - dt / 3.2) * 10)) audio.hackBeep(this.hackT);
          } else this.hackT = Math.max(0, this.hackT - dt * 0.5);
          g.hud.setHold(near ? this.hackT : 0);
          if (this.hackT >= 1) {
            g.hud.setHold(0); g.hud.setPrompt('');
            VILLA_INFO.safePanel.material.color.set(0x40ff90);
            return true;
          }
          return false;
        },
        exit: () => {
          const g = this.game;
          audio.chime();
          g.hud.notify('INTEL ACQUIRED', 'KESTREL Drive', 3.5);
          g.npcs.alertAll(g, g.player.pos);
          g.spawnReinforcements();
          audio.alarm(true);
          g.hud.say([
            ['Handler', 'You\'ve tripped the alarm. Get out of there, Calder — extraction boat is waiting at the marina.', 5],
          ]);
          this.checkpoint = { pos: VILLA_INFO.safe.clone().add(new THREE.Vector3(0, 0, 8)), facing: 0 };
        },
      },
      {
        id: 'escape',
        text: 'Escape to the extraction boat at the marina',
        target: () => MARINA.extraction,
        radius: 6,
        enter: () => { audio.targetIntensity = 1; },
        update: () => {
          const g = this.game;
          if (g.player.pos.distanceTo(new THREE.Vector3(VILLA.x, g.player.pos.y, VILLA.z)) > 260) { audio.alarm(false); audio.targetIntensity = 0.5; }
          return false;
        },
        exit: () => { audio.alarm(false); audio.targetIntensity = 0; },
      },
      {
        id: 'finale',
        text: '',
        target: () => null,
        enter: () => this.game.cutscene('finale'),
        update: () => false,
      },
    ];
  }

  start() {
    this.startTime = this.game.time;
    this.go(0);
  }

  go(i) {
    const prev = this.steps[this.step];
    prev?.exit?.();
    this.step = i;
    const s = this.steps[i];
    if (!s) return;
    if (s.text) {
      this.game.hud.setObjective(s.text);
      if (i > 0) audio.chime();
    } else this.game.hud.setObjective('');
    s.enter?.();
  }

  get current() { return this.steps[this.step]; }

  target() {
    const s = this.current;
    return s?.target ? s.target() : null;
  }

  inVilla() {
    const p = this.game.player.pos;
    return Math.hypot(p.x - VILLA.x, p.z - VILLA.z) < 140;
  }

  update(dt) {
    const s = this.current;
    if (!s) return;
    let complete = false;
    if (s.update) complete = s.update(dt);
    else if (s.radius) {
      const t = s.target();
      const p = this.game.player.car ? this.game.player.car.pos : this.game.player.pos;
      if (t && Math.hypot(p.x - t.x, p.z - t.z) < s.radius) complete = true;
    }
    if (complete) this.go(this.step + 1);
  }
}
