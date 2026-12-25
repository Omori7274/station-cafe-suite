(function attachStationWheelUI(globalScope) {
  'use strict';

  const WHEEL_ICONS = {
    fish: '<svg viewBox="0 0 24 24"><path d="M4 12c3-4 8-5 13-2l3-3v10l-3-3c-5 3-10 2-13-2z"/><circle cx="8.5" cy="11.5" r="0.9" fill="currentColor"/></svg>',
    firefly: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>',
    shelf: '<svg viewBox="0 0 24 24"><path d="M3 11h18v3H3z"/><path d="M6 14v5M18 14v5M8 14l-2 3M16 14l2 3"/></svg>',
    peek: '<svg viewBox="0 0 24 24"><path d="M18 4v16"/><path d="M6 12s2.5-4 6-4 5 4 5 4-1.5 4-5 4-6-4-6-4z"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
    nap: '<svg viewBox="0 0 24 24"><path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7 7 0 1 0 9.5 9.5z"/></svg>',
    pin: '<svg viewBox="0 0 24 24"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    clipboard: '<svg viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h4"/></svg>',
    timer: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5"/><path d="M9 2h6M12 2v3"/></svg>',
    focus: '<svg viewBox="0 0 24 24"><path d="M7 17L17 7"/><path d="M9 7h8v8"/></svg>',
    carry: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/><path d="M9 13h6"/></svg>',
    copyFile: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    cutFile: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12"/></svg>',
    pathLink: '<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    compress: '<svg viewBox="0 0 24 24"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>',
    zipBox: '<svg viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7z"/><path d="M12 5v14M10 8h2M12 11h2M10 14h2"/></svg>',
    copyText: '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></svg>',
    dropOut: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12l7 7 7-7"/></svg>',
  };

  function createWheelUI(deps) {
    const { wheelMenu, state, getDisplay, getAgState, getSettings, getCatHitBox, bridge, syncHitRegions, actions } = deps;

    function close() {
      const wasAnyOpen = state.menuOpen || state.dragWheelOpen;
      state.menuOpen = false;
      state.dragWheelOpen = false;
      state.dragWheelButtons = [];
      state.dragWheelLabelEl = null;
      state.fileDragHover = false;
      if (!wasAnyOpen) return;
      wheelMenu.classList.remove('open');
      wheelMenu.innerHTML = '';
      bridge.sendAction('menu_state', { open: false });
      syncHitRegions();
    }

    function showRadialWheel(clientX, clientY, defaultTitle, items, centerCfg) {
      const display = getDisplay();
      state.dragWheelOpen = false;
      state.dragWheelButtons = [];
      state.dragWheelLabelEl = null;
      wheelMenu.innerHTML = '';

      const ring = document.createElement('div');
      ring.className = 'wheel-ring';
      wheelMenu.appendChild(ring);

      const labelEl = document.createElement('div');
      labelEl.className = 'wheel-label';
      labelEl.textContent = defaultTitle;
      wheelMenu.appendChild(labelEl);

      const R = items.length <= 3 ? 60 : 68;
      const cx = 105;
      const cy = 105;
      items.forEach((item, idx) => {
        const ang = -Math.PI / 2 + (Math.PI * 2 * idx) / items.length;
        const bx = cx + Math.cos(ang) * R;
        const by = cy + Math.sin(ang) * R;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = item.active ? 'wheel-btn drag-hot' : 'wheel-btn';
        btn.style.left = `${Math.round(bx)}px`;
        btn.style.top = `${Math.round(by)}px`;
        btn.innerHTML = item.icon;
        btn.addEventListener('mouseenter', () => { labelEl.textContent = item.label; });
        btn.addEventListener('mouseleave', () => { labelEl.textContent = defaultTitle; });
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          close();
          item.fn();
        });
        wheelMenu.appendChild(btn);
      });

      const centerBtn = document.createElement('button');
      centerBtn.type = 'button';
      centerBtn.className = 'wheel-btn wheel-center';
      centerBtn.style.left = `${cx}px`;
      centerBtn.style.top = `${cy}px`;
      centerBtn.innerHTML = centerCfg?.icon || '✕';
      centerBtn.addEventListener('mouseenter', () => { labelEl.textContent = centerCfg?.label || '取消'; });
      centerBtn.addEventListener('mouseleave', () => { labelEl.textContent = defaultTitle; });
      centerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        close();
        centerCfg?.fn?.();
      });
      wheelMenu.appendChild(centerBtn);

      wheelMenu.classList.add('open');
      const size = 210;
      const left = Math.max(display.workLeft + 8, Math.min(display.workRight - size - 8, clientX - size / 2));
      const top = Math.max(display.workTop + 24, Math.min(display.taskbarY - size - 38, clientY - size / 2));
      wheelMenu.style.left = `${Math.round(left)}px`;
      wheelMenu.style.top = `${Math.round(top)}px`;

      state.menuOpen = true;
      bridge.sendAction('menu_state', { open: true });
      syncHitRegions();
    }

    function openContextMenu(clientX, clientY) {
      const agState = getAgState();
      const curSettings = getSettings ? getSettings() : {};
      const stayInPlace = Boolean(curSettings.stayInPlace);
      const facingLock = curSettings.facingLock || 'auto';
      const qt = state.quickTimer;
      const qtActive = Boolean(qt && qt.active && qt.endsAt > Date.now());
      let timerLabel = '站长报时（快捷倒计时）';
      if (qtActive) {
        const remSec = Math.max(0, Math.ceil((qt.endsAt - Date.now()) / 1000));
        const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
        const ss = String(remSec % 60).padStart(2, '0');
        timerLabel = `站长报时（剩 ${mm}:${ss}${qt.label ? ` · ${qt.label}` : ''}，点击调整/取消）`;
      }
      const items = [
        { icon: WHEEL_ICONS.fish, label: '拿一条小鱼干（随鼠标左键投喂）', fn: () => actions.spawnFish() },
        { icon: WHEEL_ICONS.firefly, label: state.fireflyActive ? '收起萤火虫' : '放萤火虫逗猫', fn: () => actions.toggleFirefly() },
        { icon: WHEEL_ICONS.clipboard, label: '叼住当前剪贴板（文本 / 截图）', fn: () => actions.carryClipboard?.() },
        {
          icon: WHEEL_ICONS.pin,
          active: stayInPlace,
          label: stayInPlace ? '原地待命：已开启（点击恢复自由走动）' : '原地待命（不散步不乱跑，只做原地动作）',
          fn: () => actions.toggleStayInPlace?.(),
        },
        { icon: WHEEL_ICONS.timer, active: qtActive, label: timerLabel, fn: () => actions.openTimerPrompt?.() },
        {
          icon: WHEEL_ICONS.nap,
          label: state.manualNap || state.act === 'sleep' ? '唤醒黑猫' : '亮小夜灯原地打盹',
          fn: () => actions.toggleNap(),
        },
      ];
      showRadialWheel(
        clientX,
        clientY,
        '黑猫站长 · 桌面游历',
        items,
        agState.running
          ? { icon: WHEEL_ICONS.focus, label: '切回 Antigravity 窗口', fn: () => bridge.sendAction('focus_antigravity') }
          : { icon: '✕', label: '关闭轮盘', fn: () => {} }
      );

      // Compact 3-way facing lock pill beneath the 6 o'clock button (works for both mouse & touchpad)
      const display = getDisplay();
      const wheelTop = parseFloat(wheelMenu.style.top) || 0;
      const bar = document.createElement('div');
      bar.className = 'wheel-facing-bar';
      if (wheelTop + 210 + 34 > display.taskbarY) {
        bar.classList.add('above');
      }
      const facingOpts = [
        { id: 'left', text: '◀ 朝左', tip: '固定静止朝左（跑动/扑捉时自动转向，结束后回正）' },
        { id: 'auto', text: '自动', tip: '自动朝向（放屏幕两侧默认朝向内侧）' },
        { id: 'right', text: '朝右 ▶', tip: '固定静止朝右（跑动/扑捉时自动转向，结束后回正）' },
      ];
      const labelEl = wheelMenu.querySelector('.wheel-label');
      facingOpts.forEach((opt) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = opt.id === facingLock ? 'wheel-facing-btn active' : 'wheel-facing-btn';
        b.textContent = opt.text;
        b.addEventListener('mouseenter', () => { if (labelEl) labelEl.textContent = opt.tip; });
        b.addEventListener('mouseleave', () => { if (labelEl) labelEl.textContent = '黑猫站长 · 桌面游历'; });
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          actions.setFacingLock?.(opt.id);
          bar.querySelectorAll('.wheel-facing-btn').forEach((el) => el.classList.remove('active'));
          b.classList.add('active');
        });
        bar.appendChild(b);
      });
      wheelMenu.appendChild(bar);
      syncHitRegions();
    }

    function openDragHoverWheel(slot5Cfg = null) {
      if (state.dragWheelOpen) return;
      close();

      const display = getDisplay();
      const agState = getAgState();
      const hb = getCatHitBox();
      const catCx = Math.round((hb.left + hb.right) / 2);
      const catCy = Math.round((hb.top + hb.bottom) / 2);
      const size = 210;
      const left = Math.max(display.workLeft + 10, Math.min(display.workRight - size - 10, catCx - size / 2));
      const top = Math.max(display.workTop + 42, Math.min(display.taskbarY - size - 44, catCy - size / 2 - 14));
      const screenCx = left + size / 2;
      const screenCy = top + size / 2;

      const s5 = slot5Cfg && slot5Cfg.action
        ? slot5Cfg
        : { action: 'zip_files', tag: '打包', icon: 'zipBox', label: '松手：打包为 .zip 并叼在嘴里' };

      // Plan B: Center safe zone = carry in mouth; 4 cardinal cross slots (Top / Right / Bottom / Left, 90° apart)
      const defs = [
        { action: s5.action, tag: s5.tag, icon: WHEEL_ICONS[s5.icon] || WHEEL_ICONS.zipBox, label: s5.label },
        { action: 'cut_files', tag: '剪切', icon: WHEEL_ICONS.cutFile, label: '松手：剪切文件/夹（Ctrl+V 移动）' },
        { action: 'copy_path', tag: '路径', icon: WHEEL_ICONS.pathLink, label: '松手：安静复制文件路径（不切窗）' },
        { action: 'copy_files', tag: '复制', icon: WHEEL_ICONS.copyFile, label: '松手：复制文件/夹本身（Ctrl+V 粘贴）' },
      ];

      wheelMenu.innerHTML = '';
      const ring = document.createElement('div');
      ring.className = 'wheel-ring';
      wheelMenu.appendChild(ring);

      const labelEl = document.createElement('div');
      const fitsBottom = (top + size + 40) <= display.taskbarY + 6;
      labelEl.className = `wheel-label ${fitsBottom ? 'pos-bottom' : 'pos-top'}`;
      labelEl.textContent = '松手：叼在嘴里 · 上下左右划选快捷动作';
      wheelMenu.appendChild(labelEl);

      const R = 74;
      const cx = size / 2;
      const cy = size / 2;
      const btns = [];
      defs.forEach((d, idx) => {
        const ang = -Math.PI / 2 + (Math.PI * 2 * idx) / defs.length;
        const bx = cx + Math.cos(ang) * R;
        const by = cy + Math.sin(ang) * R;
        const btn = document.createElement('div');
        btn.className = 'wheel-btn';
        btn.style.left = `${Math.round(bx)}px`;
        btn.style.top = `${Math.round(by)}px`;
        btn.innerHTML = `${d.icon}<span class="wheel-btn-tag">${d.tag}</span>`;
        wheelMenu.appendChild(btn);
        btns.push({
          action: d.action,
          label: d.label,
          el: btn,
          cx: left + bx,
          cy: top + by,
        });
      });

      wheelMenu.style.left = `${Math.round(left)}px`;
      wheelMenu.style.top = `${Math.round(top)}px`;
      wheelMenu.classList.add('open');

      state.dragWheelOpen = true;
      state.dragWheelCenter = { x: screenCx, y: screenCy };
      state.dragWheelAction = 'carry';
      state.dragWheelButtons = btns;
      state.dragWheelLabelEl = labelEl;
      state.dragWheelLastOverAt = performance.now();
      bridge.sendAction('menu_state', { open: true });
      syncHitRegions();
    }

    function updateDragHoverSelection(clientX, clientY) {
      if (!state.dragWheelOpen) return;
      const display = getDisplay();
      state.dragWheelLastOverAt = performance.now();
      state.cursorX = clientX;
      state.cursorY = clientY;

      const dx = clientX - state.dragWheelCenter.x;
      const dy = clientY - state.dragWheelCenter.y;
      const distFromCenter = Math.hypot(dx, dy);

      if (distFromCenter > 158) {
        close();
        return;
      }

      let best = null;
      if (distFromCenter >= 36) {
        let bestDist = Infinity;
        for (const b of state.dragWheelButtons) {
          const d = Math.hypot(clientX - b.cx, clientY - b.cy);
          if (d < bestDist) {
            bestDist = d;
            best = b;
          }
        }
        if (bestDist > 58) best = null;
      }

      for (const b of state.dragWheelButtons) {
        b.el.classList.toggle('drag-hot', b === best);
      }

      if (best) {
        state.dragWheelAction = best.action;
        if (state.dragWheelLabelEl) state.dragWheelLabelEl.textContent = best.label;
      } else {
        state.dragWheelAction = 'carry';
        if (state.dragWheelLabelEl) state.dragWheelLabelEl.textContent = '松手：叼在嘴里 · 上下左右划选快捷动作';
      }

      if (state.dragWheelLabelEl) {
        const wheelTop = parseFloat(wheelMenu.style.top) || 0;
        const wheelBot = wheelTop + 210;
        const cursorInLowerHalf = dy > 22;
        const fitsTop = wheelTop >= display.workTop + 38;
        const fitsBot = wheelBot + 38 <= display.taskbarY + 6;
        const useTop = cursorInLowerHalf ? fitsTop : !fitsBot;
        state.dragWheelLabelEl.classList.toggle('pos-top', useTop);
        state.dragWheelLabelEl.classList.toggle('pos-bottom', !useTop);
      }
    }

    function openCarriedPocketWheel(clientX, clientY) {
      if (!state.carried.count) return;
      const paths = state.carried.items.map((i) => i.path);
      const sizePart = state.carried.sizeLabel ? ` · ${state.carried.sizeLabel}` : '';
      const title = `嘴里叼着：${state.carried.label.slice(0, 14)}${sizePart}`;
      const isSingleArchive = state.carried.count === 1 && state.carried.kind === 'archive';
      const singleClip = state.carried.count === 1 ? state.carried.items[0]?.clipType : '';
      const items = [
        singleClip
          ? {
              icon: singleClip === 'text' ? WHEEL_ICONS.copyText : WHEEL_ICONS.copyFile,
              label: singleClip === 'text' ? '写回原文本到剪贴板（Ctrl+V 粘贴）' : '写回原截图到剪贴板（Ctrl+V 粘贴）',
              fn: () => void bridge.executeFileAction('copy_clip_item', paths),
            }
          : { icon: WHEEL_ICONS.copyFile, label: '复制文件/夹（Ctrl+V 粘贴）', fn: () => void bridge.executeFileAction('copy_files', paths) },
        ...(!singleClip ? [
          { icon: WHEEL_ICONS.cutFile, label: '剪切文件/夹（Ctrl+V 移动）', fn: () => void bridge.executeFileAction('cut_files', paths) },
        ] : [
          { icon: WHEEL_ICONS.copyFile, label: '以文件形式复制（可粘贴到文件夹）', fn: () => void bridge.executeFileAction('copy_files', paths) },
        ]),
        ...(!isSingleArchive ? [{
          icon: WHEEL_ICONS.zipBox,
          label: '打包成 .zip 并换成叼着压缩包',
          fn: () => void bridge.executeFileAction('zip_files', paths),
        }] : []),
        { icon: WHEEL_ICONS.dropOut, label: '放下嘴里的全部内容（吐出）', fn: () => actions.dropOffCarry() },
      ];
      showRadialWheel(clientX, clientY, title, items, { icon: '✕', label: '继续叼着（按住嘴边包裹可直接向外拖出）', fn: () => {} });

      // Multi-file pocket drawer: click a row to copy that single item, or × to drop just that item
      if (state.carried.items.length > 1) {
        const display = getDisplay();
        const wheelTop = parseFloat(wheelMenu.style.top) || 0;
        const listEl = document.createElement('div');
        listEl.className = 'wheel-pocket-list';
        if (wheelTop + 218 + 136 > display.taskbarY) {
          listEl.classList.add('above');
        }
        state.carried.items.forEach((it, idx) => {
          const row = document.createElement('div');
          row.className = 'wheel-pocket-row';
          row.title = `点击单独复制「${it.name}」`;

          const nameSpan = document.createElement('span');
          nameSpan.className = 'wheel-pocket-name';
          nameSpan.textContent = it.isDir ? `📁 ${it.name}` : it.name;
          row.appendChild(nameSpan);

          if (it.sizeLabel) {
            const szSpan = document.createElement('span');
            szSpan.className = 'wheel-pocket-size';
            szSpan.textContent = it.sizeLabel;
            row.appendChild(szSpan);
          }

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'wheel-pocket-del';
          delBtn.textContent = '×';
          delBtn.title = '从嘴里单独移除此项';
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void bridge.removeCarriedItem?.(idx).then((nextSummary) => {
              close();
              if (nextSummary && nextSummary.count > 0) {
                setTimeout(() => openCarriedPocketWheel(clientX, clientY), 40);
              }
            });
          });
          row.appendChild(delBtn);

          row.addEventListener('click', (e) => {
            e.stopPropagation();
            close();
            if (it.clipType) void bridge.executeFileAction('copy_clip_item', [it.path]);
            else void bridge.executeFileAction('copy_files', [it.path]);
          });
          listEl.appendChild(row);
        });
        wheelMenu.appendChild(listEl);
        syncHitRegions();
      }
    }

    return {
      close,
      openContextMenu,
      openDragHoverWheel,
      updateDragHoverSelection,
      openCarriedPocketWheel,
    };
  }

  globalScope.StationWheelUI = { createWheelUI, WHEEL_ICONS };
})(typeof window !== 'undefined' ? window : globalThis);
