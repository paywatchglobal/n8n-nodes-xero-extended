import type { IDataObject } from 'n8n-workflow';

export interface BankTransactionUpdateInput {
	organizationId: string;
	bankTransactionId: string;
	lineItems: IDataObject[];
	date?: string;
	reference?: string;
	status?: string;
	lineAmountTypes?: string;
}

export const RECONCILED_HINT =
	'Xero does not allow edits to a reconciled bank transaction. Unreconcile it in Xero first, or post a separate adjusting transaction.';

export function parseLineItemsJson(input: unknown): IDataObject[] {
	let parsed: unknown = input;
	if (typeof input === 'string') {
		try {
			parsed = JSON.parse(input);
		} catch (error) {
			throw new Error(`Invalid JSON in Line Items: ${(error as Error).message}`);
		}
	}
	if (!Array.isArray(parsed)) {
		throw new Error('Line Items JSON must be an array of line items');
	}
	return parsed as IDataObject[];
}

export function buildLineItemsFromUi(lineItemsValues: IDataObject[] | undefined): IDataObject[] {
	const lineItems: IDataObject[] = [];
	for (const lineItemValue of lineItemsValues ?? []) {
		const lineItem: IDataObject = {};
		if (lineItemValue.description) lineItem.Description = lineItemValue.description as string;
		if (lineItemValue.quantity) lineItem.Quantity = lineItemValue.quantity as number;
		if (lineItemValue.unitAmount) lineItem.UnitAmount = lineItemValue.unitAmount as string;
		if (lineItemValue.lineAmount) lineItem.LineAmount = lineItemValue.lineAmount as string;
		if (lineItemValue.accountCode) lineItem.AccountCode = lineItemValue.accountCode as string;
		if (lineItemValue.itemCode) lineItem.ItemCode = lineItemValue.itemCode as string;
		if (lineItemValue.taxType) lineItem.TaxType = lineItemValue.taxType as string;
		if (lineItemValue.taxAmount) lineItem.TaxAmount = lineItemValue.taxAmount as string;
		if (lineItemValue.lineItemId) lineItem.LineItemID = lineItemValue.lineItemId as string;

		if (lineItemValue.trackingUi) {
			const trackingValues = (lineItemValue.trackingUi as IDataObject).trackingValues as
				| IDataObject[]
				| undefined;
			if (trackingValues && trackingValues.length > 0) {
				const tracking: IDataObject[] = [];
				for (const trackingValue of trackingValues) {
					if (trackingValue.name && trackingValue.option) {
						tracking.push({ Name: trackingValue.name, Option: trackingValue.option });
					}
				}
				lineItem.Tracking = tracking;
			}
		}
		lineItems.push(lineItem);
	}
	return lineItems;
}

/**
 * Xero replaces the whole LineItems set on update, so an empty set would wipe the transaction.
 * Contact, bank account and type are deliberately not sent: they stay as they are in Xero.
 */
export function buildBankTransactionUpdateBody(input: BankTransactionUpdateInput): IDataObject {
	if (!input.bankTransactionId || !input.bankTransactionId.trim()) {
		throw new Error('Bank Transaction ID is required');
	}
	if (!Array.isArray(input.lineItems) || input.lineItems.length === 0) {
		throw new Error(
			'At least one line item is required: Xero replaces the existing line items with the set you send, so always send the full set',
		);
	}
	const body: IDataObject = {
		organizationId: input.organizationId,
		BankTransactionID: input.bankTransactionId.trim(),
		LineItems: input.lineItems,
	};
	if (input.date) body.Date = input.date;
	if (input.reference) body.Reference = input.reference;
	if (input.status) body.Status = input.status;
	if (input.lineAmountTypes) body.LineAmountTypes = input.lineAmountTypes;
	return body;
}

function errorBody(error: unknown): IDataObject | undefined {
	const e = error as IDataObject & { response?: IDataObject; cause?: IDataObject };
	const candidates: unknown[] = [
		e?.error,
		e?.response?.body,
		e?.response?.data,
		(e?.cause as IDataObject | undefined)?.error,
		(e?.cause as IDataObject | undefined)?.response &&
			((e.cause as IDataObject).response as IDataObject).data,
	];
	for (const candidate of candidates) {
		if (!candidate) continue;
		if (typeof candidate === 'string') {
			try {
				const parsed = JSON.parse(candidate);
				if (parsed && typeof parsed === 'object') return parsed as IDataObject;
			} catch {
				continue;
			}
		} else if (typeof candidate === 'object') {
			return candidate as IDataObject;
		}
	}
	return undefined;
}

/** The validation messages Xero returned, in order and without duplicates. */
export function extractXeroValidationMessages(error: unknown): string[] {
	const body = errorBody(error);
	if (!body) return [];
	const messages: string[] = [];
	const elements = (body.Elements as IDataObject[] | undefined) ?? [];
	for (const element of elements) {
		for (const v of (element.ValidationErrors as IDataObject[] | undefined) ?? []) {
			if (typeof v.Message === 'string') messages.push(v.Message);
		}
		for (const lineItem of (element.LineItems as IDataObject[] | undefined) ?? []) {
			for (const v of (lineItem.ValidationErrors as IDataObject[] | undefined) ?? []) {
				if (typeof v.Message === 'string') messages.push(v.Message);
			}
		}
	}
	if (messages.length === 0 && body.Type === 'ValidationException' && typeof body.Message === 'string') {
		messages.push(body.Message);
	}
	return [...new Set(messages)];
}

export function isReconciledEditError(messages: string[]): boolean {
	return messages.some((m) => /reconcil/i.test(m));
}

/** A readable message and description for a Xero 400, or undefined when it carries no validation detail. */
export function describeXeroValidationError(
	error: unknown,
): { message: string; description: string } | undefined {
	const messages = extractXeroValidationMessages(error);
	if (messages.length === 0) return undefined;
	if (isReconciledEditError(messages)) {
		return {
			message: `Xero refused the edit: the transaction is reconciled. ${messages.join(' ')}`,
			description: RECONCILED_HINT,
		};
	}
	return {
		message: `Xero validation error: ${messages.join('; ')}`,
		description: messages.join('\n'),
	};
}
