import { composeStacks } from '@objectstack/spec';
import { createCrmStack } from './crm-stack';

// The helper-built wiring (see crm-stack.ts): the stack is the composition of
// what a helper returns, so no stack key in this file is a literal.
export default composeStacks([createCrmStack({ id: 'com.example.crm18' })]);
