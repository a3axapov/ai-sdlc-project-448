# Подтверждение базовых спецификаций

## Расчёт доступа

| Сценарий | Тест или место в коде |
| --- | --- |
| [Доступ по прямому разрешению](specs/access-calculation/spec.md#L11) | [`access.test.ts`](../src/domain/access.test.ts#L30-L35) проверяет `granted: true` и единственный прямой источник `p1`. |
| [Доступ по разрешению группы](specs/access-calculation/spec.md#L16) | [`access.test.ts`](../src/domain/access.test.ts#L37-L42) проверяет `granted: true` и источник `p3` группы `support`. |
| [Разрешения других субъектов и сервисов](specs/access-calculation/spec.md#L21) | [`access.ts`](../src/domain/access.ts#L17-L28) фильтрует по сервису, идентификатору сотрудника и его группам. [`access.test.ts`](../src/domain/access.test.ts#L19-L35) проверяет, что в источниках Бориса на «Учёт» нет разрешений для чужой группы и другого сервиса. |
| [Прямой и групповой источники одновременно](specs/access-calculation/spec.md#L30) | [`access.test.ts`](../src/domain/access.test.ts#L44-L52) проверяет оба источника и порядок: прямой `p4` раньше группового `p3`, хотя в [конфигурации](../src/domain/access.test.ts#L19-L24) они записаны наоборот. |
| [Разрешения нескольких групп на один сервис](specs/access-calculation/spec.md#L35) | [`access.ts`](../src/domain/access.ts#L19-L33) отбирает все совпадения и сохраняет порядок. [Тест с похожим названием](../src/domain/access.test.ts#L54-L58) проверяет только один групповой источник. |
| [У сотрудника нет подходящих разрешений](specs/access-calculation/spec.md#L40) | [`access.test.ts`](../src/domain/access.test.ts#L60-L64) проверяет полный результат `{ granted: false, sources: [] }`. |
| [Ни одно разрешение не относится к запрошенному сервису](specs/access-calculation/spec.md#L45) | [`access.test.ts`](../src/domain/access.test.ts#L66-L70) проверяет отказ для неизвестного сервиса. Пустой список источников подтверждает [`access.ts`](../src/domain/access.ts#L19-L33). |
| [После удаления прямого разрешения остаётся групповой источник](specs/access-calculation/spec.md#L50) | [`permissions.test.ts`](../src/app/permissions.test.ts#L51-L57) удаляет `p1` и проверяет, что доступ сохранился с единственным групповым источником `p2`. |
| [Та же конфигурация в разные моменты](specs/access-calculation/spec.md#L59) | [`access.test.ts`](../src/domain/access.test.ts#L72-L85) сравнивает результаты для двух дат. [`access.ts`](../src/domain/access.ts#L3-L34) требует `at`, но не использует его и не читает часы. |

## Импорт конфигурации

| Сценарий | Тест или место в коде |
| --- | --- |
| [Экспорт текущей конфигурации](specs/config-import/spec.md#L18) | [`config-file.ts`](../src/app/config-file.ts#L15-L27) записывает версию `1`; [`config-file.test.ts`](../src/app/config-file.test.ts#L14-L25) проверяет версию и совпадение данных после повторного импорта. [`Permissions.test.tsx`](../src/components/Permissions.test.tsx#L123-L139) проверяет имя и содержимое скачиваемого файла после удаления разрешения. |
| [Пустые списки и неизвестные поля](specs/config-import/spec.md#L24) | [`config-file.test.ts`](../src/app/config-file.test.ts#L27-L40) проверяет импорт пустых списков и игнорирование лишних полей. [`config-file.ts`](../src/app/config-file.ts#L73-L104) собирает записи и `subject` из известных полей. |
| [Неверный JSON](specs/config-import/spec.md#L33) | [`config-file.test.ts`](../src/app/config-file.test.ts#L44-L46) проверяет единственную ошибку разбора. |
| [Корень не является объектом](specs/config-import/spec.md#L38) | [`config-file.test.ts`](../src/app/config-file.test.ts#L48-L53) проверяет отклонение массива и `null`. [`config-file.ts`](../src/app/config-file.ts#L21-L22) исключает также другие значения, которые не являются объектами. |
| [Версия отсутствует или не является целым числом](specs/config-import/spec.md#L43) | [`config-file.test.ts`](../src/app/config-file.test.ts#L55-L65) проверяет отсутствующее поле и строку `"1"`; [`config-file.ts`](../src/app/config-file.ts#L147-L150) отклоняет и дробные числа. |
| [Версия новее поддерживаемой](specs/config-import/spec.md#L48) | [`config-file.test.ts`](../src/app/config-file.test.ts#L67-L71) проверяет отказ и обе версии в сообщении. |
| [Текущая или более ранняя версия](specs/config-import/spec.md#L53) | [`config-file.test.ts`](../src/app/config-file.test.ts#L21-L25) проверяет повторный импорт версии `1`. [`config-file.ts`](../src/app/config-file.ts#L147-L164) допускает к проверке структуры любое целое число не больше `1`. |
| [Отсутствующий список или неверная запись](specs/config-import/spec.md#L62) | [`config-file.test.ts`](../src/app/config-file.test.ts#L73-L83) проверяет отсутствующий список и ошибку с индексом записи. [`config-file.ts`](../src/app/config-file.ts#L29-L61) продолжает проверять записи, а [парсер](../src/app/config-file.ts#L158-L169) проверяет все списки до проверки ссылок. |
| [Повтор идентификатора в списке](specs/config-import/spec.md#L68) | [`config-file.test.ts`](../src/app/config-file.test.ts#L85-L89) проверяет индекс повторного сервиса и его `id` в сообщении. |
| [Ссылки на отсутствующие записи](specs/config-import/spec.md#L77) | [`config-file.test.ts`](../src/app/config-file.test.ts#L91-L113) проверяет ошибки всех четырёх видов ссылок; [отдельный тест](../src/app/config-file.test.ts#L121-L128) проверяет сбор двух ошибок за один импорт. |
| [Успешная замена](specs/config-import/spec.md#L86) | [`Permissions.test.tsx`](../src/components/Permissions.test.tsx#L81-L96) проверяет статус, новый список разрешений и сохранённый JSON; [`index.ts`](../src/app/index.ts#L29-L34) заменяет весь объект, а [`ConfigTransfer.tsx`](../src/components/ConfigTransfer.tsx#L50) задаёт текст статуса. |
| [Отказ без изменений](specs/config-import/spec.md#L91) | [`Permissions.test.tsx`](../src/components/Permissions.test.tsx#L98-L109) проверяет сообщение, прежнее число разрешений и отсутствие записи в изначально пустом хранилище. [`index.ts`](../src/app/index.ts#L50-L56) возвращает ошибку до замены, в том числе когда сохранённая копия уже есть. |
| [Корректный файл после ошибки](specs/config-import/spec.md#L96) | [`Permissions.test.tsx`](../src/components/Permissions.test.tsx#L111-L119) проверяет статус и исчезновение ошибки; [`index.ts`](../src/app/index.ts#L50-L56) подтверждает применение корректного файла. |
| [Восстановление сохранённой конфигурации](specs/config-import/spec.md#L105) | [`storage.test.ts`](../src/app/storage.test.ts#L30-L41) проверяет восстановление данных и совпадение записи с экспортом; [`Permissions.test.tsx`](../src/components/Permissions.test.tsx#L70-L78) проверяет восстановление изменений при повторном открытии. |
| [Восстановление учебных данных](specs/config-import/spec.md#L110) | [`storage.test.ts`](../src/app/storage.test.ts#L26-L28) проверяет пустое хранилище, [другие тесты](../src/app/storage.test.ts#L43-L54) — повреждённый JSON и неверные ссылки. [`storage.ts`](../src/app/storage.ts#L8-L19) также возвращает учебные данные при исключении чтения. |
| [Ошибка записи в хранилище](specs/config-import/spec.md#L115) | [`index.ts`](../src/app/index.ts#L31-L34) обновляет состояние вкладки до попытки записи; [`storage.ts`](../src/app/storage.ts#L21-L27) перехватывает исключение записи. |
