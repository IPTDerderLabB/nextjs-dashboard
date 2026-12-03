'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import postgres from 'postgres';
import { z } from 'zod';
import { AuthError } from 'next-auth';
import { signIn } from '../../auth';
import type { State } from './definitions';

const sql = postgres(process.env.POSTGRES_URL!, { ssl: 'require' });

const InvoiceFormSchema = z.object({
  id: z.string().uuid(),
  customerId: z
    .string({ invalid_type_error: 'Please select a customer.' })
    .min(1, 'Please select a customer.')
    .refine(
      (id) => !id || z.string().uuid().safeParse(id).success,
      'Please select a valid customer.',
    ),
  amount: z.coerce
    .number()
    .gt(0, { message: 'Please enter an amount greater than $0.' })
    .max(21_474_836.47, { message: 'Please enter a smaller amount.' })
    .refine(
      (amount) => Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-8,
      'Please enter an amount with no more than two decimal places.',
    ),
  status: z.enum(['pending', 'paid'], {
    invalid_type_error: 'Please select an invoice status.',
  }),
  date: z.string(),
});

const InvoiceActionSchema = InvoiceFormSchema.omit({ id: true, date: true });

async function ensureCustomerExists(customerId: string) {
  const customers = await sql`
    SELECT id
    FROM customers
    WHERE id = ${customerId}
  `;

  if (customers.length === 0) {
    throw new Error('The selected customer does not exist.');
  }
}

export async function createInvoice(
  _previousState: State,
  formData: FormData,
): Promise<State> {
  const validatedFields = InvoiceActionSchema.safeParse({
    customerId: formData.get('customerId'),
    amount: formData.get('amount'),
    status: formData.get('status'),
  });

  if (!validatedFields.success) {
    return {
      errors: validatedFields.error.flatten().fieldErrors,
      message: 'Missing Fields. Failed to Create Invoice.',
    };
  }

  const { customerId, amount, status } = validatedFields.data;
  try {
    const amountInCents = Math.round(amount * 100);
    const date = new Date().toISOString().slice(0, 10);

    await ensureCustomerExists(customerId);

    const inserted = await sql`
      INSERT INTO invoices (customer_id, amount, status, date)
      VALUES (${customerId}, ${amountInCents}, ${status}, ${date})
      RETURNING id
    `;

    if (inserted.length === 0) {
      throw new Error('The invoice could not be created.');
    }
  } catch (error) {
    console.error('Database Error: Failed to Create Invoice.', error);
    return { message: 'Database Error: Failed to Create Invoice.' };
  }

  revalidatePath('/dashboard/invoices');
  revalidatePath('/dashboard');
  redirect('/dashboard/invoices');
}

export async function updateInvoice(
  id: string,
  _previousState: State,
  formData: FormData,
): Promise<State> {
  const validatedFields = InvoiceActionSchema.safeParse({
    customerId: formData.get('customerId'),
    amount: formData.get('amount'),
    status: formData.get('status'),
  });

  if (!validatedFields.success) {
    return {
      errors: validatedFields.error.flatten().fieldErrors,
      message: 'Missing Fields. Failed to Update Invoice.',
    };
  }

  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) {
    return { message: 'Failed to Update Invoice.' };
  }

  const { customerId, amount, status } = validatedFields.data;
  try {
    const amountInCents = Math.round(amount * 100);

    await ensureCustomerExists(customerId);

    const updated = await sql`
      UPDATE invoices
      SET customer_id = ${customerId}, amount = ${amountInCents}, status = ${status}
      WHERE id = ${parsedId.data}
      RETURNING id
    `;

    if (updated.length === 0) {
      throw new Error('The invoice to update does not exist.');
    }
  } catch (error) {
    console.error('Database Error: Failed to Update Invoice.', error);
    return { message: 'Database Error: Failed to Update Invoice.' };
  }

  revalidatePath('/dashboard/invoices');
  revalidatePath('/dashboard');
  redirect('/dashboard/invoices');
}

export async function deleteInvoice(
  id: string,
  _previousState: State,
  _formData: FormData,
): Promise<State> {
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) {
    return { message: 'Failed to Delete Invoice.' };
  }

  try {
    const deleted = await sql`
      DELETE FROM invoices
      WHERE id = ${parsedId.data}
      RETURNING id
    `;

    if (deleted.length === 0) {
      throw new Error('The invoice to delete does not exist.');
    }
  } catch (error) {
    console.error('Database Error: Failed to Delete Invoice.', error);
    return { message: 'Database Error: Failed to Delete Invoice.' };
  }

  revalidatePath('/dashboard/invoices');
  revalidatePath('/dashboard');
  return { message: null, errors: {} };
}

export async function authenticate(
  _previousState: string | undefined,
  formData: FormData,
): Promise<string | undefined> {
  try {
    await signIn('credentials', formData);
  } catch (error) {
    if (error instanceof AuthError) {
      switch (error.type) {
        case 'CredentialsSignin':
          return 'Invalid credentials.';
        default:
          return 'Something went wrong.';
      }
    }

    throw error;
  }
}
