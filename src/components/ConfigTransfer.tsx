import { Alert, Button, Group, List, Paper, Stack, Text, Title } from "@mantine/core";
import { formatLocalInstant } from "../app";
import type { ImportPreview, ImportState, Permission } from "../app";

type Props = {
  exportJson: () => string;
  state: ImportState;
  onSelect: (file: File) => void;
  onConfirm: (preview: ImportPreview) => void;
  onCancel: () => void;
};

const rowLabels = {
  added: "Появится",
  removed: "Исчезнет",
  changed: "Изменится",
  kept: "Отзыв сохранится",
};

const describeInstant = (utc: string) => `${formatLocalInstant(utc)} (${utc})`;

const describePermission = (permission: Permission) => {
  const subject = permission.subject.type === "group" ? "группа" : "сотрудник";
  const interval =
    permission.startsAt !== undefined && permission.expiresAt !== undefined
      ? `с ${describeInstant(permission.startsAt)} до ${describeInstant(permission.expiresAt)}`
      : "постоянное разрешение";
  const revocation = permission.revokedAt
    ? `, отозвано с ${describeInstant(permission.revokedAt)}`
    : "";
  return `${subject} ${permission.subject.id}, сервис ${permission.serviceId}, ${interval}${revocation}`;
};

export const ConfigTransfer = ({ exportJson, state, onSelect, onConfirm, onCancel }: Props) => {
  const preservedRevocationCount = state.status === "applied" ? state.preservedRevocationCount : 0;
  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Конфигурация
        </Title>
        <Group>
          <Button
            component="a"
            variant="default"
            data-testid="export-link"
            download="access-policy-config.json"
            href={`data:application/json;charset=utf-8,${encodeURIComponent(exportJson())}`}
          >
            Экспортировать
          </Button>
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Импортировать конфигурацию"
            data-testid="import-input"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) {
                onSelect(file);
              }
            }}
          />
        </Group>
        {state.status === "preview" && (
          <Stack data-testid="import-preview">
            <Title order={3} size="h4">
              Предпросмотр импорта
            </Title>
            {state.refreshed && (
              <Text component="output">
                Конфигурация изменилась. Проверьте предпросмотр и подтвердите импорт снова.
              </Text>
            )}
            {state.preview.directoriesChanged && (
              <Text>Изменятся сотрудники, группы, сервисы или членство в группах.</Text>
            )}
            {state.preview.orderChanged && <Text>Изменится порядок разрешений.</Text>}
            {!state.preview.directoriesChanged &&
              !state.preview.orderChanged &&
              state.preview.rows.length === 0 && (
                <Text data-testid="import-preview-empty">Изменений нет</Text>
              )}
            {state.preview.rows.length > 0 && (
              <List>
                {state.preview.rows.map((row) => (
                  <List.Item
                    key={row.permission.id}
                    data-testid={`import-preview-${row.kind}-${row.permission.id}`}
                  >
                    {rowLabels[row.kind]}: {row.permission.id} —{" "}
                    {row.kind === "changed" && `${describePermission(row.previous)} → `}
                    {describePermission(row.permission)}
                  </List.Item>
                ))}
              </List>
            )}
            <Group>
              <Button
                data-testid="import-confirm"
                onClick={() => onConfirm(state.preview)}
                onKeyDown={(event) => {
                  // Удержание Enter не означает согласие с пересчитанным предпросмотром.
                  if (event.key === "Enter" && event.repeat) {
                    event.preventDefault();
                  }
                }}
              >
                Подтвердить импорт
              </Button>
              <Button variant="default" data-testid="import-cancel" onClick={onCancel}>
                Отменить
              </Button>
            </Group>
          </Stack>
        )}
        {state.status === "applied" && (
          <Text data-testid="import-status">Конфигурация заменена</Text>
        )}
        {preservedRevocationCount > 0 && (
          <Text component="output">
            Учтены локальные отзывы. Разрешений с добавленным или более ранним отзывом, чем в файле:{" "}
            {preservedRevocationCount}
          </Text>
        )}
        {state.status === "error" && (
          <Alert
            color="red"
            title="Файл не принят, конфигурация осталась прежней"
            data-testid="import-error"
          >
            <List>
              {state.errors.map((error) => (
                <List.Item key={error}>{error}</List.Item>
              ))}
            </List>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
};
