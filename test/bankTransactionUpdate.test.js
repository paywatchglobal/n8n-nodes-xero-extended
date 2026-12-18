// Runs against the compiled output: `npm test` builds first.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	buildBankTransactionUpdateBody,
	parseLineItemsJson,
	describeXeroValidationError,
	RECONCILED_HINT,
} = require('../dist/nodes/XeroPlus/BankTransactionUpdate');
const { Xeroplus } = require('../dist/nodes/XeroPlus/Xeroplus.node');

const TENANT = 'tenant-1';
const TXN = '90f0dd52-207d-4ae1-8036-dd3e43d3a0b2';
const LINES = [
	{ Description: 'Employer A', LineAmount: 415000, AccountCode: '610' },
	{ Description: 'Employer B', LineAmount: 733, AccountCode: '610' },
];

function reconciledError() {
	return {
		statusCode: 400,
		error: {
			ErrorNumber: 10,
			Type: 'ValidationException',
			Message: 'A validation exception occurred',
			Elements: [
				{
					BankTransactionID: TXN,
					ValidationErrors: [
						{
							Message:
								'This Bank Transaction cannot be edited as it has been reconciled with a Bank Statement.',
						},
					],
				},
			],
		},
	};
}

// A minimal IExecuteFunctions stand-in: one input item, the given parameters, and a recorded HTTP call.
function fakeContext(params, respond) {
	const calls = [];
	const ctx = {
		calls,
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
		getNode: () => ({ name: 'Xero +', type: 'xeroplus', typeVersion: 1, parameters: {} }),
		continueOnFail: () => false,
		helpers: {
			requestOAuth2: async (credentialType, options) => {
				calls.push({ credentialType, options: JSON.parse(JSON.stringify(options)) });
				return respond(options);
			},
			returnJsonArray: (data) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
			constructExecutionMetaData: (items) => items,
		},
	};
	return ctx;
}

test('the update body carries the full line item set and only the fields given', () => {
	const body = buildBankTransactionUpdateBody({
		organizationId: TENANT,
		bankTransactionId: ` ${TXN} `,
		lineItems: LINES,
		reference: 'AUTOPOSTING-1-2',
	});
	assert.deepEqual(body, {
		organizationId: TENANT,
		BankTransactionID: TXN,
		LineItems: LINES,
		Reference: 'AUTOPOSTING-1-2',
	});
	assert.equal('Contact' in body, false);
	assert.equal('BankAccount' in body, false);
	assert.equal('Date' in body, false);
});

test('an update with no line items is refused before anything is sent', () => {
	assert.throws(
		() => buildBankTransactionUpdateBody({ organizationId: TENANT, bankTransactionId: TXN, lineItems: [] }),
		/always send the full set/,
	);
	assert.throws(
		() => buildBankTransactionUpdateBody({ organizationId: TENANT, bankTransactionId: '', lineItems: LINES }),
		/Bank Transaction ID is required/,
	);
});

test('line items JSON accepts a string or an array and rejects anything else', () => {
	assert.deepEqual(parseLineItemsJson(JSON.stringify(LINES)), LINES);
	assert.deepEqual(parseLineItemsJson(LINES), LINES);
	assert.throws(() => parseLineItemsJson('{not json'), /Invalid JSON in Line Items/);
	assert.throws(() => parseLineItemsJson('{"a":1}'), /must be an array/);
});

test('a reconciled-transaction refusal becomes a readable message', () => {
	const readable = describeXeroValidationError(reconciledError());
	assert.match(readable.message, /transaction is reconciled/);
	assert.match(readable.message, /cannot be edited as it has been reconciled/);
	assert.equal(readable.description, RECONCILED_HINT);
});

test('other validation errors list every Xero message, including line item ones', () => {
	const readable = describeXeroValidationError({
		error: JSON.stringify({
			Type: 'ValidationException',
			Message: 'A validation exception occurred',
			Elements: [
				{
					ValidationErrors: [{ Message: 'Account code 999 is not a valid code.' }],
					LineItems: [{ ValidationErrors: [{ Message: 'Description cannot be empty.' }] }],
				},
			],
		}),
	});
	assert.equal(
		readable.message,
		'Xero validation error: Account code 999 is not a valid code.; Description cannot be empty.',
	);
	assert.equal(describeXeroValidationError({ message: 'socket hang up' }), undefined);
});

test('update POSTs to BankTransactions/{id} with the tenant header and returns Xero\'s transaction', async () => {
	const updated = { BankTransactionID: TXN, Total: 415733, LineItems: LINES };
	const ctx = fakeContext(
		{
			resource: 'banktransactions',
			operation: 'update',
			organizationId: TENANT,
			bankTransactionId: TXN,
			lineItemsInputMethod: 'json',
			lineItemsJson: JSON.stringify(LINES),
			updateFields: { reference: 'AUTOPOSTING-9-9' },
		},
		() => ({ BankTransactions: [updated] }),
	);
	const [out] = await new Xeroplus().execute.call(ctx);
	assert.equal(ctx.calls.length, 1);
	const { credentialType, options } = ctx.calls[0];
	assert.equal(credentialType, 'xeroplusOAuth2Api');
	assert.equal(options.method, 'POST');
	assert.equal(options.uri, `https://api.xero.com/api.xro/2.0/BankTransactions/${TXN}`);
	assert.equal(options.headers['Xero-tenant-id'], TENANT);
	assert.deepEqual(options.body, {
		BankTransactionID: TXN,
		LineItems: LINES,
		Reference: 'AUTOPOSTING-9-9',
	});
	assert.deepEqual(out.map((o) => o.json), [updated]);
});

test('update on a reconciled transaction fails with the readable reconciled message', async () => {
	const ctx = fakeContext(
		{
			resource: 'banktransactions',
			operation: 'update',
			organizationId: TENANT,
			bankTransactionId: TXN,
			lineItemsInputMethod: 'json',
			lineItemsJson: LINES,
			updateFields: {},
		},
		() => {
			throw reconciledError();
		},
	);
	await assert.rejects(() => new Xeroplus().execute.call(ctx), (error) => {
		assert.match(error.message, /transaction is reconciled/);
		assert.equal(error.description, RECONCILED_HINT);
		return true;
	});
});

test('update with no line items sends nothing', async () => {
	const ctx = fakeContext(
		{
			resource: 'banktransactions',
			operation: 'update',
			organizationId: TENANT,
			bankTransactionId: TXN,
			lineItemsInputMethod: 'json',
			lineItemsJson: '[]',
			updateFields: {},
		},
		() => ({}),
	);
	await assert.rejects(() => new Xeroplus().execute.call(ctx), /always send the full set/);
	assert.equal(ctx.calls.length, 0);
});
