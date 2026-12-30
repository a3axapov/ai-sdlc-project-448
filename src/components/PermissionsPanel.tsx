import { Button, Group, NativeSelect, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { describePermissionInterval, formatLocalInstant } from "../app";
import type { Config, GrantResult, Permission, RevokeResult, Simulator, Subject } from "../app";

type Props = {
  config: Config;
  configImportId: Simulator["configImportId"];
  onGrant: Simulator["grantPermission"];
  onRemove: Simulator["removePermission"];
  onRevoke: Simulator["revokePermission"];
};

const grantMessages: Record<GrantResult, string> = {
  granted: "Разрешение выдано",
  exists: "Это разрешение уже выдано",
  "missing-expiry": "Укажите окончание, если задано начало",
  "invalid-time": "Укажите допустимое местное время",
  "invalid-order": "Окончание должно быть позже начала",
  "unknown-target": "Выберите существующего получателя и сервис",
  "changed-config": "Конфигурация изменилась. Проверьте получателя и сервис",
};

const revokeMessages: Record<RevokeResult, string> = {
  revoked: "Разрешение отозвано",
  "already-revoked": "Разрешение уже отозвано",
  "not-revocable": "Это разрешение нельзя отозвать",
  "invalid-time": "Укажите допустимое местное время",
  "invalid-evaluation-time": "Укажите допустимое время проверки",
};

const subjectName = (subject: Subject, config: Config): string => {
  if (subject.type === "user") {
    return config.users.find(({ id }) => id === subject.id)?.name ?? subject.id;
  }
  const name = config.groups.find(({ id }) => id === subject.id)?.name ?? subject.id;
  return `Группа «${name}»`;
};

const describePermission = (permission: Permission, config: Config): string => {
  const service = config.services.find(({ id }) => id === permission.serviceId);
  return `${subjectName(permission.subject, config)}: ${service?.name ?? permission.serviceId}`;
};

const toSubject = (value: string): Subject | null => {
  const [type, ...idParts] = value.split(":");
  const id = idParts.join(":");
  return (type === "user" || type === "group") && id ? { type, id } : null;
};

export const PermissionsPanel = ({
  config,
  configImportId,
  onGrant,
  onRemove,
  onRevoke,
}: Props) => {
  const [selection, setSelection] = useState({
    importId: configImportId,
    subjectValue: "",
    serviceId: "",
  });
  const { subjectValue, serviceId } =
    selection.importId === configImportId ? selection : { subjectValue: "", serviceId: "" };
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [message, setMessage] = useState("");
  const revokedAtInput = useRef<HTMLInputElement>(null);

  const subject = toSubject(subjectValue);

  const grant = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!subject || !serviceId) {
      return;
    }
    setMessage(grantMessages[await onGrant(subject, serviceId, { startsAt, expiresAt })]);
  };

  const revoke = async (permissionId: string) => {
    const input = revokedAtInput.current;
    if (!input?.validity.valid) {
      setMessage(revokeMessages["invalid-time"]);
      return;
    }
    setMessage(revokeMessages[await onRevoke(permissionId, input.value)]);
  };

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Разрешения
        </Title>
        <TextInput
          label="Момент отзыва"
          description="Местное время. При пустом поле — на выбранный момент проверки"
          type="datetime-local"
          data-testid="permission-revoked-at"
          ref={revokedAtInput}
        />
        {config.permissions.map((permission) => (
          <Group
            key={permission.id}
            justify="space-between"
            data-testid={`permission-item-${permission.id}`}
          >
            <Stack gap={0}>
              <Text>{describePermission(permission, config)}</Text>
              {permission.startsAt !== undefined && (
                <Text size="sm" c="dimmed">
                  {describePermissionInterval(permission)}
                </Text>
              )}
              {permission.revokedAt !== undefined && (
                <Text size="sm" c="dimmed">
                  Отозвано с {formatLocalInstant(permission.revokedAt)}
                </Text>
              )}
            </Stack>
            <Group gap="xs">
              {permission.startsAt !== undefined && permission.revokedAt === undefined && (
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  data-testid={`permission-revoke-${permission.id}`}
                  onClick={() => revoke(permission.id)}
                >
                  Отозвать
                </Button>
              )}
              <Button
                variant="default"
                size="xs"
                data-testid={`permission-remove-${permission.id}`}
                onClick={() => onRemove(permission.id)}
              >
                Удалить
              </Button>
            </Group>
          </Group>
        ))}
        <form onSubmit={grant} onInvalid={() => setMessage(grantMessages["invalid-time"])}>
          <Stack gap="sm">
            <Group align="flex-end">
              <NativeSelect
                label="Кому выдать"
                data-testid="permission-subject-select"
                value={subjectValue}
                onChange={(event) =>
                  setSelection({
                    importId: configImportId,
                    subjectValue: event.currentTarget.value,
                    serviceId,
                  })
                }
                data={[
                  { value: "", label: "Не выбрано" },
                  ...config.users.map((user) => ({ value: `user:${user.id}`, label: user.name })),
                  ...config.groups.map((group) => ({
                    value: `group:${group.id}`,
                    label: `Группа «${group.name}»`,
                  })),
                ]}
              />
              <NativeSelect
                label="К какому сервису"
                data-testid="permission-service-select"
                value={serviceId}
                onChange={(event) =>
                  setSelection({
                    importId: configImportId,
                    subjectValue,
                    serviceId: event.currentTarget.value,
                  })
                }
                data={[
                  { value: "", label: "Не выбран" },
                  ...config.services.map((service) => ({ value: service.id, label: service.name })),
                ]}
              />
            </Group>
            <Group align="flex-end">
              <TextInput
                label="Начало действия"
                description="При пустом поле — с текущей минуты"
                type="datetime-local"
                data-testid="permission-starts-at"
                value={startsAt}
                onChange={(event) => setStartsAt(event.currentTarget.value)}
              />
              <TextInput
                label="Окончание действия"
                description="В этот момент доступ уже закрыт"
                type="datetime-local"
                data-testid="permission-expires-at"
                value={expiresAt}
                onChange={(event) => setExpiresAt(event.currentTarget.value)}
              />
              <Button type="submit" data-testid="permission-add" disabled={!subject || !serviceId}>
                Выдать
              </Button>
            </Group>
            <Text size="sm" c="dimmed">
              Время местное. Оба поля пустые — разрешение бессрочное.
            </Text>
          </Stack>
        </form>
        {message && (
          <Text component="output" data-testid="permission-message">
            {message}
          </Text>
        )}
      </Stack>
    </Paper>
  );
};
