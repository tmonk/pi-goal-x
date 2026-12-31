// The goal settings in the Goal view. Changes go to the project's or the person's own settings file, as pi's menu does.
import { Button, Dropdown, Heading, Input, SegmentedControl, Stack, Switch, Text } from "@earendil-works/elanor-react";
import { useState } from "react";
import type { SettingField } from "./contract.ts";

type Scope = "project" | "global";
type Press = (name: string, ...params: Record<string, unknown>[]) => void;

export function SettingsForm({ fields, press }: { fields: SettingField[]; press: Press }) {
	const [scope, setScope] = useState<Scope>("project");
	const [advanced, setAdvanced] = useState(false);
	const shown = fields.filter((field) => advanced || !field.advanced);
	const changed = fields.filter((field) => field.advanced && (field.set.project || field.set.global || field.env)).length;
	const sections = [...new Set(shown.map((field) => field.section))];
	return (
		<Stack align="stretch" gap="large">
			<SegmentedControl.Root<Scope> style={{ alignSelf: "start" }} aria-label="Where changes are saved" value={[scope]} onValueChange={([next]) => next && setScope(next)}>
				<SegmentedControl.Item value="project">This project</SegmentedControl.Item>
				<SegmentedControl.Item value="global">All my projects</SegmentedControl.Item>
			</SegmentedControl.Root>
			{sections.map((section) => (
				<Stack align="stretch" gap="medium" key={section}>
					<Heading level={3} size={6}>{section}</Heading>
					{shown.filter((field) => field.section === section).map((field) => <Row field={field} key={`${scope}.${field.key}`} press={press} scope={scope} />)}
				</Stack>
			))}
			<Button density="compact" hierarchy="tertiary" style={{ alignSelf: "start" }} onClick={() => setAdvanced(!advanced)}>
				{advanced ? "Hide advanced settings" : changed ? `Show advanced settings (${changed} changed)` : "Show advanced settings"}
			</Button>
		</Stack>
	);
}

function Row({ field, scope, press }: { field: SettingField; scope: Scope; press: Press }) {
	/** One value for each of the field's paths: a model is a provider and a model. */
	const write = (...values: unknown[]) => press("settings.set", ...values.map((value, at) => ({ scope, path: field.paths[at]!, value })));
	const reset = () => press("settings.unset", ...field.paths.map((path) => ({ scope, path })));
	const off = !!field.env;
	const note = field.env ? `Set by ${field.env}.` : field.help;
	return (
		<Stack align="stretch" gap="xSmall" style={{ alignSelf: "stretch" }}>
			<Stack align="center" direction="row" gap="auto" style={{ alignSelf: "stretch" }}>
				<Text style={{ minWidth: 0, overflowWrap: "anywhere" }}>{field.label}</Text>
				<Stack align="center" direction="row" gap="small" style={{ flexShrink: 0 }}>
					{field.set[scope] && !off && <Button density="compact" hierarchy="tertiary" onClick={reset}>Reset</Button>}
					<Control field={field} off={off} write={write} />
				</Stack>
			</Stack>
			{note && <Text style={{ opacity: 0.65 }}>{note}</Text>}
			{field.kind === "verify" && (
				<Stack align="start" gap="xSmall">
					<Text style={{ fontFamily: "monospace", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{field.value}</Text>
					{field.trusted ? <Text style={{ opacity: 0.65 }}>Trusted.</Text> : <Button density="compact" onClick={() => press("trust", {})}>Trust these commands for this project</Button>}
				</Stack>
			)}
		</Stack>
	);
}

function Control({ field, off, write }: { field: SettingField; off: boolean; write: (...values: unknown[]) => void }) {
	const [wrong, setWrong] = useState(false);
	if (field.kind === "verify") return null;
	if (field.kind === "boolean") return <Switch.Root aria-label={field.label} checked={field.value === "true"} disabled={off} onCheckedChange={(on) => write(on !== !!field.inverted)}><Switch.Thumb /></Switch.Root>;
	if (field.kind === "choice") {
		const items = (field.choices ?? []).map((value) => ({ value, label: value }));
		return (
			<Dropdown.Root<string> items={items} value={field.value || null} disabled={off} onValueChange={(next) => next !== null && next !== field.value && write(next)}>
				<Dropdown.Trigger aria-label={field.label}>
					<Dropdown.Value placeholder="Default" />
					<Dropdown.Icon />
				</Dropdown.Trigger>
				<Dropdown.Portal>
					<Dropdown.Positioner>
						<Dropdown.Popup>
							<Dropdown.List>
								{items.map((item) => (
									<Dropdown.Item key={item.value} value={item.value}>
										<Dropdown.ItemText>{item.label}</Dropdown.ItemText>
										<Dropdown.ItemIndicator />
									</Dropdown.Item>
								))}
							</Dropdown.List>
						</Dropdown.Popup>
					</Dropdown.Positioner>
				</Dropdown.Portal>
			</Dropdown.Root>
		);
	}
	// Saved on Enter or on leaving the field.
	const save = (typed: string) => {
		const value = typed.trim();
		if (value === field.value || !value) return;
		if (field.kind === "number") return write(/^\d+$/.test(value) ? Number(value) : value);
		if (field.kind !== "model") return write(value);
		const slash = value.indexOf("/");
		const whole = slash > 0 && slash < value.length - 1;
		setWrong(!whole);
		if (whole) write(value.slice(0, slash), value.slice(slash + 1));
	};
	const input = (
		<Input
			aria-label={field.label}
			defaultValue={field.value}
			disabled={off}
			key={field.value}
			placeholder={field.kind === "model" ? "provider/model" : "Default"}
			style={{ width: field.kind === "model" ? 180 : 96 }}
			onBlur={(event) => save(event.currentTarget.value)}
			onKeyDown={(event) => event.key === "Enter" && save(event.currentTarget.value)}
		/>
	);
	return (
		<Stack align="end" gap="xSmall">
			{input}
			{wrong && <Text>Type it as provider/model.</Text>}
		</Stack>
	);
}
