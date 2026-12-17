import * as obsidian from 'obsidian';
import { openAndReveal } from 'obsidian-kit';

export class ShortcutMethods {
  findCommandByName(name) {
    const cmds = this.app.commands.commands;
    for (const id of Object.keys(cmds)) {
      if (cmds[id].name === name) return id;
    }
    return null;
  }

  runQuickAdd(which) {
    const id = this.findCommandByName('QuickAdd: ' + which);
    if (!id) {
      new obsidian.Notice('Comando "QuickAdd: ' + which + '" não encontrado.');
      return;
    }
    this.app.commands.executeCommandById(id);
  }

  runShortcut(s) {
    const target = (s.target || '').trim();
    if (!target) { new obsidian.Notice('Atalho sem destino configurado.'); return; }
    if (s.type === 'url') {
      window.open(target, '_blank');
    } else if (s.type === 'file') {
      let f = this.app.vault.getAbstractFileByPath(target);
      if (!f) f = this.app.metadataCache.getFirstLinkpathDest(target, '');
      if (f instanceof obsidian.TFile) openAndReveal(this.app.workspace, this.app.workspace.getLeaf('tab'), f);
      else new obsidian.Notice('Arquivo não encontrado: ' + target);
    } else {
      let id = target;
      if (target.startsWith('name:')) id = this.findCommandByName(target.slice(5).trim());
      if (id && this.app.commands.commands[id]) this.app.commands.executeCommandById(id);
      else new obsidian.Notice('Comando não encontrado: ' + target.replace(/^name:/, ''));
    }
  }
}
