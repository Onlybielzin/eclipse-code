/**
 * Migracoes do SQLite do app novo. Cada entrada roda uma vez, em ordem, dentro de
 * uma transacao, e avanca PRAGMA user_version. Nunca edite uma migracao ja publicada:
 * acrescente outra.
 *
 * Invariantes que o proprio banco garante (defesa em profundidade; o TaskService
 * ja recusa antes com DomainError):
 *   - subtarefa em estado final nao muda (trigger subtasks_final_immutable).
 *   - no maximo um Lider (leader-pty) nao encerrado por tarefa (indice parcial).
 *   - no maximo um papel Lider ativo por projeto e nome de papel unico por projeto.
 *   - entregas (artifacts) e atividade nunca sao alteradas (triggers *_append_only).
 */
export interface Migration {
  version: number
  name: string
  sql: string
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'esquema inicial',
    sql: `
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE roles (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        description TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('claude', 'codex')),
        model TEXT,
        prompt_template TEXT NOT NULL,
        is_lead INTEGER NOT NULL CHECK (is_lead IN (0, 1)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE UNIQUE INDEX roles_name_unique ON roles(project_id, name_key) WHERE deleted_at IS NULL;
      CREATE UNIQUE INDEX roles_one_lead ON roles(project_id) WHERE is_lead = 1 AND deleted_at IS NULL;

      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        context_id TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('team', 'solo')),
        worktree_path TEXT,
        branch TEXT,
        base_branch TEXT,
        lead_role_id TEXT REFERENCES roles(id),
        solo_provider TEXT CHECK (solo_provider IS NULL OR solo_provider IN ('claude', 'codex')),
        status TEXT NOT NULL CHECK (status IN ('open', 'archived')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE INDEX tasks_by_project ON tasks(project_id, status, created_at);

      CREATE TABLE subtasks (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES roles(id),
        title TEXT NOT NULL,
        instructions TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN
          ('submitted', 'working', 'input_required', 'completed', 'failed', 'canceled')),
        status_message TEXT,
        failure_code TEXT,
        reference_task_ids TEXT NOT NULL,
        session_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER
      );
      CREATE INDEX subtasks_by_task ON subtasks(task_id, created_at);
      CREATE TRIGGER subtasks_final_immutable
        BEFORE UPDATE ON subtasks
        WHEN OLD.state IN ('completed', 'failed', 'canceled')
        BEGIN SELECT RAISE(ABORT, 'final_state: subtarefa em estado final nao muda'); END;

      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        subtask_id TEXT REFERENCES subtasks(id) ON DELETE CASCADE,
        role_id TEXT REFERENCES roles(id),
        kind TEXT NOT NULL CHECK (kind IN ('leader-pty', 'member-acp')),
        provider TEXT NOT NULL CHECK (provider IN ('claude', 'codex')),
        model TEXT,
        cwd TEXT NOT NULL,
        provider_session_id TEXT,
        pid INTEGER,
        status TEXT NOT NULL CHECK (status IN ('starting', 'running', 'exited')),
        active_turn_id TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        end_reason TEXT,
        exit_code INTEGER
      );
      CREATE INDEX sessions_by_task ON sessions(task_id, started_at);
      CREATE INDEX sessions_open ON sessions(status) WHERE status <> 'exited';
      CREATE UNIQUE INDEX sessions_one_live_leader
        ON sessions(task_id) WHERE kind = 'leader-pty' AND status <> 'exited';

      CREATE TABLE turns (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        subtask_id TEXT NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        stop_reason TEXT,
        error_json TEXT,
        final_text TEXT
      );
      CREATE INDEX turns_by_subtask ON turns(subtask_id, started_at);

      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        subtask_id TEXT NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
        author TEXT NOT NULL CHECK (author IN ('leader', 'member', 'user', 'system')),
        parts_json TEXT NOT NULL,
        turn_id TEXT,
        created_at INTEGER NOT NULL,
        seq INTEGER NOT NULL
      );
      CREATE INDEX messages_by_subtask ON messages(subtask_id, seq);

      CREATE TABLE artifacts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        subtask_id TEXT NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        format TEXT NOT NULL CHECK (format IN ('structured', 'unformatted')),
        delivery_json TEXT NOT NULL,
        parts_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        seq INTEGER NOT NULL
      );
      CREATE INDEX artifacts_by_subtask ON artifacts(subtask_id, seq);
      CREATE INDEX artifacts_by_turn ON artifacts(turn_id, seq);
      CREATE TRIGGER artifacts_append_only
        BEFORE UPDATE ON artifacts
        BEGIN SELECT RAISE(ABORT, 'entrega gravada nao muda'); END;

      CREATE TABLE activity (
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        subtask_id TEXT NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (session_id, seq)
      );
      CREATE INDEX activity_by_subtask ON activity(subtask_id, seq);
      CREATE INDEX activity_by_turn ON activity(turn_id, seq);
      CREATE TRIGGER activity_append_only
        BEFORE UPDATE ON activity
        BEGIN SELECT RAISE(ABORT, 'atividade gravada nao muda'); END;

      CREATE TABLE questions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        subtask_id TEXT REFERENCES subtasks(id) ON DELETE CASCADE,
        items_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('open', 'answered', 'dismissed')),
        answers_json TEXT,
        created_at INTEGER NOT NULL,
        answered_at INTEGER
      );
      CREATE INDEX questions_open ON questions(task_id) WHERE status = 'open';

      CREATE TABLE events (
        revision INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        event_json TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'fila duravel de avisos ao Lider',
    sql: `
      CREATE TABLE leader_notices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        delivered_at INTEGER
      );
      CREATE INDEX leader_notices_pending ON leader_notices(task_id, id) WHERE delivered_at IS NULL;
    `,
  },
  {
    version: 3,
    name: 'status de trabalho da tarefa',
    sql: `
      ALTER TABLE tasks ADD COLUMN workflow_status TEXT NOT NULL DEFAULT 'a_fazer'
        CHECK (workflow_status IN
          ('a_fazer', 'em_andamento', 'pergunta', 'em_revisao', 'pronto_lancar', 'lancado'));
      UPDATE tasks SET workflow_status = 'lancado' WHERE status = 'archived';
    `,
  },
  {
    version: 4,
    name: 'perguntas substituidas e respondidas no terminal',
    // SQLite nao altera CHECK: recria a tabela com os dois status novos e copia as linhas.
    // Nenhuma tabela aponta para questions, entao trocar a tabela nao quebra chave estrangeira.
    sql: `
      CREATE TABLE questions_v4 (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        subtask_id TEXT REFERENCES subtasks(id) ON DELETE CASCADE,
        items_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN
          ('open', 'answered', 'dismissed', 'superseded', 'answered_in_terminal')),
        answers_json TEXT,
        created_at INTEGER NOT NULL,
        answered_at INTEGER
      );
      INSERT INTO questions_v4 (id, task_id, subtask_id, items_json, status, answers_json,
        created_at, answered_at)
        SELECT id, task_id, subtask_id, items_json, status, answers_json, created_at, answered_at
        FROM questions ORDER BY rowid;
      DROP TABLE questions;
      ALTER TABLE questions_v4 RENAME TO questions;
      CREATE INDEX questions_open ON questions(task_id) WHERE status = 'open';
    `,
  },
  {
    version: 5,
    name: 'configuracoes do app',
    sql: `
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    name: 'aviso ao Lider guarda a subtarefa',
    // Sem FK: aviso de subtarefa apagada continua legivel; NULL para aviso sem subtarefa.
    sql: `ALTER TABLE leader_notices ADD COLUMN subtask_id TEXT;`,
  },
  {
    version: 7,
    name: 'comando de iniciar por tarefa',
    sql: `
      ALTER TABLE tasks ADD COLUMN start_command TEXT;
      ALTER TABLE tasks ADD COLUMN start_dir TEXT;
    `,
  },
  {
    version: 8,
    name: 'acesso por papel',
    // name_key segue roleNameKey: sem acento e minusculo. O Lider nunca muda.
    sql: `
      ALTER TABLE roles ADD COLUMN access TEXT NOT NULL DEFAULT 'full'
        CHECK (access IN ('full','no_commit','read_only'));
      UPDATE roles SET access = 'read_only' WHERE name_key = 'revisor' AND is_lead = 0;
      UPDATE roles SET access = 'no_commit' WHERE name_key = 'dev' AND is_lead = 0;
    `,
  },
  {
    version: 9,
    name: 'nome da tarefa',
    sql: `
      ALTER TABLE tasks ADD COLUMN name TEXT NOT NULL DEFAULT '';
      UPDATE tasks SET name = title;
    `,
  },
  {
    version: 10,
    name: 'status cancelado',
    // O CHECK da coluna (migracao 3) recusa 'cancelado'. Nao recria tasks (FKs com CASCADE):
    // troca so a coluna. Nenhum indice ou trigger usa workflow_status.
    sql: `
      ALTER TABLE tasks ADD COLUMN workflow_status_v10 TEXT NOT NULL DEFAULT 'a_fazer'
        CHECK (workflow_status_v10 IN
          ('a_fazer', 'em_andamento', 'pergunta', 'em_revisao', 'pronto_lancar', 'lancado', 'cancelado'));
      UPDATE tasks SET workflow_status_v10 = workflow_status;
      ALTER TABLE tasks DROP COLUMN workflow_status;
      ALTER TABLE tasks RENAME COLUMN workflow_status_v10 TO workflow_status;
    `,
  },
  {
    version: 11,
    name: 'status em espera',
    // Mesmo metodo da migracao 10: o CHECK recusa 'em_espera', entao troca so a coluna.
    sql: `
      ALTER TABLE tasks ADD COLUMN workflow_status_v11 TEXT NOT NULL DEFAULT 'a_fazer'
        CHECK (workflow_status_v11 IN
          ('a_fazer', 'em_andamento', 'pergunta', 'em_revisao', 'pronto_lancar', 'em_espera', 'lancado', 'cancelado'));
      UPDATE tasks SET workflow_status_v11 = workflow_status;
      ALTER TABLE tasks DROP COLUMN workflow_status;
      ALTER TABLE tasks RENAME COLUMN workflow_status_v11 TO workflow_status;
    `,
  },
  {
    version: 12,
    name: 'descricao da tarefa',
    sql: `ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT '';`,
  },
  {
    version: 13,
    name: 'status lancada e esperando outra',
    // Mesmo metodo das migracoes 10 e 11: o CHECK recusa os status novos, entao troca so a coluna.
    // wait_for_task_id sem FK: a tarefa esperada pode sumir e a espera continua (so a tela avisa).
    sql: `
      ALTER TABLE tasks ADD COLUMN workflow_status_v13 TEXT NOT NULL DEFAULT 'a_fazer'
        CHECK (workflow_status_v13 IN
          ('a_fazer', 'esperando_outra', 'em_andamento', 'pergunta', 'em_revisao', 'pronto_lancar',
           'subiu', 'em_espera', 'lancado', 'cancelado'));
      UPDATE tasks SET workflow_status_v13 = workflow_status;
      ALTER TABLE tasks DROP COLUMN workflow_status;
      ALTER TABLE tasks RENAME COLUMN workflow_status_v13 TO workflow_status;
      ALTER TABLE tasks ADD COLUMN wait_for_task_id TEXT;
    `,
  },
  {
    version: 14,
    name: 'status personalizados',
    // Mesmo metodo das migracoes 10, 11 e 13 (o CHECK recusa 'personalizado'). custom_status_id sem
    // cascade: o TaskService recusa apagar status com tarefa, e o banco tambem (FK).
    sql: `
      CREATE TABLE custom_task_statuses (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE task_status_overrides (
        status TEXT PRIMARY KEY CHECK (status IN
          ('a_fazer', 'esperando_outra', 'em_andamento', 'pergunta', 'em_revisao', 'pronto_lancar',
           'subiu', 'em_espera', 'lancado', 'cancelado')),
        name TEXT,
        color TEXT
      );
      ALTER TABLE tasks ADD COLUMN workflow_status_v14 TEXT NOT NULL DEFAULT 'a_fazer'
        CHECK (workflow_status_v14 IN
          ('a_fazer', 'esperando_outra', 'em_andamento', 'pergunta', 'em_revisao', 'pronto_lancar',
           'subiu', 'personalizado', 'em_espera', 'lancado', 'cancelado'));
      UPDATE tasks SET workflow_status_v14 = workflow_status;
      ALTER TABLE tasks DROP COLUMN workflow_status;
      ALTER TABLE tasks RENAME COLUMN workflow_status_v14 TO workflow_status;
      ALTER TABLE tasks ADD COLUMN custom_status_id TEXT REFERENCES custom_task_statuses(id);
    `,
  },
  {
    version: 15,
    name: 'comportamento do status personalizado',
    // active = agentes seguem (igual a antes); standby = como em_espera; done = como lancado.
    sql: `
      ALTER TABLE custom_task_statuses ADD COLUMN behavior TEXT NOT NULL DEFAULT 'active'
        CHECK (behavior IN ('active', 'standby', 'done'));
    `,
  },
  {
    version: 16,
    name: 'ordem manual dos projetos',
    // Ordem atual (created_at, id) vira 0..n-1; projeto novo entra no fim (insertProject).
    sql: `
      ALTER TABLE projects ADD COLUMN position INTEGER;
      UPDATE projects SET position = (
        SELECT COUNT(*) FROM projects q
        WHERE q.created_at < projects.created_at
           OR (q.created_at = projects.created_at AND q.id < projects.id)
      );
    `,
  },
  {
    version: 17,
    name: 'lider pelo ACP e atividade do lider',
    // Mesmo metodo das migracoes 10 e 13: o CHECK de kind recusa 'leader-acp', entao troca so a
    // coluna (NUNCA recria sessions: FKs com CASCADE). O indice unico usa kind, entao sai antes
    // e volta valendo para os dois tipos de Lider.
    sql: `
      DROP INDEX sessions_one_live_leader;
      ALTER TABLE sessions ADD COLUMN kind_v17 TEXT NOT NULL DEFAULT 'member-acp'
        CHECK (kind_v17 IN ('leader-pty', 'leader-acp', 'member-acp'));
      UPDATE sessions SET kind_v17 = kind;
      ALTER TABLE sessions DROP COLUMN kind;
      ALTER TABLE sessions RENAME COLUMN kind_v17 TO kind;
      CREATE UNIQUE INDEX sessions_one_live_leader
        ON sessions(task_id) WHERE kind IN ('leader-pty', 'leader-acp') AND status <> 'exited';

      CREATE TABLE leader_activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX leader_activity_by_task ON leader_activity(task_id, id);
      CREATE TRIGGER leader_activity_append_only
        BEFORE UPDATE ON leader_activity
        BEGIN SELECT RAISE(ABORT, 'atividade do lider gravada nao muda'); END;
    `,
  },
  {
    version: 18,
    name: 'anexos no aviso ao lider',
    // Lista de {path, name, mime_type}: arquivos da mensagem do usuario (a pasta do app guarda o arquivo).
    sql: `ALTER TABLE leader_notices ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';`,
  },
  {
    version: 19,
    name: 'atalhos de comando',
    // project_id NULL = vale em todos os projetos. position e global (MAX + 1 ao criar).
    // tasks.start_command fica sem uso: nao vira atalho (decisao do Lider).
    sql: `
      CREATE TABLE shortcuts (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        command TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX shortcuts_by_project ON shortcuts(project_id, position);
    `,
  },
  {
    version: 20,
    name: 'cor do projeto',
    // NULL = sem cor. Valor #rrggbb ou #rrggbbaa (a tela valida; o main valida no IPC).
    sql: `
      ALTER TABLE projects ADD COLUMN text_color TEXT;
      ALTER TABLE projects ADD COLUMN bg_color TEXT;
    `,
  },
  {
    version: 21,
    name: 'pasta das worktrees do projeto',
    // NULL = pasta padrao do app (<userData>/worktrees/<projectId>).
    sql: `ALTER TABLE projects ADD COLUMN worktrees_path TEXT;`,
  },
  {
    version: 22,
    name: 'issue da tarefa',
    // owner/repo#N normalizado; NULL = sem issue. Quem grava e a ferramenta tarefa_vincular_issue.
    sql: `ALTER TABLE tasks ADD COLUMN issue_ref TEXT;`,
  },
  {
    version: 23,
    name: 'marca de mensagem do usuario na fila do lider',
    // 1 so em sendToLeader: aviso do app ([eclipse]) e mensagem do usuario dividem a tabela.
    sql: `ALTER TABLE leader_notices ADD COLUMN from_user INTEGER NOT NULL DEFAULT 0;`,
  },
]

export const LATEST_SCHEMA_VERSION = MIGRATIONS.at(-1)?.version ?? 0
