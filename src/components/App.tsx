import { Container, List, NativeSelect, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { describePermissionInterval, formatLocalInstant, useSimulator } from "../app";
import type { AccessExplanationItem, AccessSource, AccessStatus, Config } from "../app";
import { ConfigTransfer } from "./ConfigTransfer";
import { PermissionsPanel } from "./PermissionsPanel";

const describeSource = (source: AccessSource, config: Config): string => {
  if (source.kind === "direct") {
    return "Прямое разрешение";
  }
  const group = config.groups.find((candidate) => candidate.id === source.groupId);
  return `Группа «${group?.name ?? source.groupId}»`;
};

const statusLabels: Record<AccessStatus, string> = {
  active: "действует",
  pending: "ещё не началось",
  expired: "истекло",
  revoked: "отозвано",
};

const invalidEvaluationMessage = "Укажите допустимый момент проверки";

const ExplanationRows = ({
  items,
  config,
}: {
  items: AccessExplanationItem[] | undefined;
  config: Config;
}) => {
  if (!items) {
    return <Text>{invalidEvaluationMessage}</Text>;
  }
  if (items.length === 0) {
    return <Text>Разрешений для этой пары нет</Text>;
  }
  return (
    <List>
      {items.map(({ source, status, interval, effectiveRevokedAt }) => {
        const revokedTime = effectiveRevokedAt ? formatLocalInstant(effectiveRevokedAt) : null;
        return (
          <List.Item
            key={source.permissionId}
            data-testid={`explanation-item-${source.permissionId}`}
            data-status={status}
          >
            {describeSource(source, config)} — {statusLabels[status]}
            {revokedTime &&
              (status === "revoked" ? ` с ${revokedTime}` : `; отозвано с ${revokedTime}`)}
            {interval && ` (${describePermissionInterval(interval)})`}
          </List.Item>
        );
      })}
    </List>
  );
};

export const App = () => {
  const {
    ready,
    config,
    configImportId,
    groupId,
    userId,
    serviceId,
    visibleUsers,
    selectGroup,
    selectUser,
    selectService,
    evaluationTime,
    setEvaluationTime,
    checkAccess,
    grantPermission,
    removePermission,
    revokePermission,
    exportJson,
    importState,
    selectImportFile,
    confirmImport,
    cancelImport,
  } = useSimulator();
  if (!ready) {
    return <Text>Загрузка конфигурации…</Text>;
  }

  const hasSelection = userId !== "" && serviceId !== "";
  const result = hasSelection ? checkAccess(userId, serviceId) : null;
  let accessMessage = "Выберите сотрудника и сервис";
  if (result) {
    accessMessage = result.granted ? "Доступ есть" : "Доступа нет";
  } else if (hasSelection) {
    accessMessage = invalidEvaluationMessage;
  }

  return (
    <Container size="sm" py="xl">
      <Stack gap="md">
        <Title order={1}>Симулятор политик доступа</Title>
        <NativeSelect
          label="Группа"
          data-testid="group-filter"
          value={groupId}
          onChange={(event) => selectGroup(event.currentTarget.value)}
          data={[
            { value: "", label: "Все группы" },
            ...config.groups.map((group) => ({ value: group.id, label: group.name })),
          ]}
        />
        <NativeSelect
          label="Сотрудник"
          data-testid="user-select"
          value={userId}
          onChange={(event) => selectUser(event.currentTarget.value)}
          data={[
            { value: "", label: "Не выбран" },
            ...visibleUsers.map((user) => ({ value: user.id, label: user.name })),
          ]}
        />
        <NativeSelect
          label="Сервис"
          data-testid="service-select"
          value={serviceId}
          onChange={(event) => selectService(event.currentTarget.value)}
          data={[
            { value: "", label: "Не выбран" },
            ...config.services.map((service) => ({ value: service.id, label: service.name })),
          ]}
        />
        <TextInput
          label="Момент проверки доступа"
          description="Местное время браузера"
          type="datetime-local"
          data-testid="evaluation-time"
          value={evaluationTime}
          onChange={(event) => setEvaluationTime(event.currentTarget.value)}
        />
        <Paper withBorder p="md">
          <Text data-testid="access-result" fw={600}>
            {accessMessage}
          </Text>
          {result?.granted && (
            <List data-testid="access-sources" mt="sm">
              {result.sources.map((source) => (
                <List.Item key={source.permissionId}>{describeSource(source, config)}</List.Item>
              ))}
            </List>
          )}
          {hasSelection && (
            <Stack data-testid="access-explanation" gap="xs" mt="md">
              <Title order={2} size="h5">
                Объяснение доступа
              </Title>
              <ExplanationRows items={result?.explanation} config={config} />
            </Stack>
          )}
        </Paper>
        <PermissionsPanel
          config={config}
          configImportId={configImportId}
          onGrant={grantPermission}
          onRemove={removePermission}
          onRevoke={revokePermission}
        />
        <ConfigTransfer
          exportJson={exportJson}
          state={importState}
          onSelect={selectImportFile}
          onConfirm={confirmImport}
          onCancel={cancelImport}
        />
      </Stack>
    </Container>
  );
};
