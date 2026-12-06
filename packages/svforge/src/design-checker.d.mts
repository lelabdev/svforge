export interface DesignCheckDiagnostic {
	status: 'error';
	msg: string;
	file?: string;
	reference?: string;
	source?: 'Skeleton' | 'SVForge' | 'project';
}

export interface ComponentDuplicate {
	filename: string;
	kind: 'Skeleton' | 'SVForge' | 'project';
}

export function findComponentDuplicate(projectRoot: string, filename: string): ComponentDuplicate | null;
export function checkDesignSystem(projectRoot?: string): Promise<DesignCheckDiagnostic[]>;
export function printDesignSystemResults(diagnostics: DesignCheckDiagnostic[]): void;
