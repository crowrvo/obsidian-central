import * as obsidian from 'obsidian';

export const VIEW_TYPE = 'central-dashboard';
export const AGENDA_TYPE = 'central-agenda';
export const PORTS_TYPE = 'central-portas';
export const SERVICES_DIR = 'Servicos/';
export const EVENTS_DIR = 'Agenda/';
export const moment = obsidian.moment;
export const TASKS_DIR = 'Tarefas/';
export const PROJECTS_DIR = 'Projetos/';
export const CONCESSOES_DIR = 'Concessoes/';
export const RESUMOS_DIR = 'Resumos/';
export const RESUMOS_BASE = 'Resumos.base';
export const session = { lastProjectContext: null };
export const PRIORITY_RANK = { urgente: 4, alta: 3, normal: 2, baixa: 1 };
export const PRIORITY_LABEL = { urgente: 'Urgente', alta: 'Alta', normal: 'Normal', baixa: 'Baixa' };
export const DONE_WORDS = ['concluída', 'concluida', 'concluído', 'concluido', 'feito', 'done'];

export const DEFAULT_SHORTCUTS = [
  { label: 'Nova tarefa', icon: 'plus', type: 'command', target: 'name:QuickAdd: Nova tarefa' },
  { label: 'Novo projeto', icon: 'folder-plus', type: 'command', target: 'name:QuickAdd: Novo projeto' },
  { label: 'Abrir Tarefas', icon: 'list-checks', type: 'file', target: 'Tarefas.base' },
  { label: 'Abrir Projetos', icon: 'folder-kanban', type: 'file', target: 'Projetos.base' },
  { label: 'Buscar', icon: 'search', type: 'command', target: 'global-search:open' },
  { label: 'Concessões', icon: 'building-2', type: 'command', target: 'central:open-concessao' },
  { label: 'Novo impedimento', icon: 'octagon-alert', type: 'command', target: 'central:new-impedimento' },
  { label: 'Paleta de comandos', icon: 'terminal', type: 'command', target: 'command-palette:open' },
  { label: 'Novo evento', icon: 'calendar-plus', type: 'command', target: 'central:new-event' },
  { label: 'Agenda', icon: 'calendar-days', type: 'command', target: 'central:open-agenda' },
  { label: 'Portas', icon: 'network', type: 'command', target: 'central:open-portas' },
];

export const DEFAULT_SETTINGS = {
  openOnStart: true,
  dashArea: '',
  favProjects: [],
  syncMinutes: 30,
  workStart: 10,
  workEnd: 19,
  workHoursMigrated: false,
  defaultView: 'month',
  agendaShortcutsAdded: false,
  concessaoShortcutsAdded: false,
  portasShortcutAdded: false,
  shortcuts: DEFAULT_SHORTCUTS.map((s) => Object.assign({}, s)),
};

export const KIND_ICON = { impedimento: 'lock', reuniao: 'users', compromisso: 'calendar', tarefa: 'list-checks', externo: 'clock', folga: 'palmtree' };
export const IMPED_RE = /impediment|aguardando|bloque/i;
export const TASK_PREFIX_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[.\]\s?/;
export const PROJECT_STATUSES = ['Planejado', 'Em andamento', 'Pausado', 'Concluído'];

// Acrescenta "- [ ] texto" ao fim da seção (names[0] é criada se faltar).
export const PROJECT_SECTIONS = ['A fazer', 'Próximas ações'];
export const TASK_SECTIONS = ['Próxima ação', 'Próximas ações'];
export const TASK_AREAS = ['Pessoal', 'Trabalho', 'Saúde', 'Casa', 'Finanças'];
// Escopo do dashboard: projeto sem área conta como Trabalho; tarefa herda a área do projeto.
export const PROJECT_AREAS = ['Trabalho', 'Pessoal'];
export const projectArea = (fm) => (fm && String(fm.area || '').trim() === 'Pessoal' ? 'Pessoal' : 'Trabalho');
