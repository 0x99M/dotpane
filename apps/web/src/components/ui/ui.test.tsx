// @vitest-environment happy-dom
// Shared UI components (UI-BASIC §1): labels, focus, roles and states.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { choose, last, setupDom } from '../../test/render.tsx';
import { Badge } from './Badge.tsx';
import { Button, buttonClasses } from './Button.tsx';
import { Card } from './Card.tsx';
import { cx } from './cx.ts';
import { Dialog } from './Dialog.tsx';
import { EmptyState } from './EmptyState.tsx';
import { ErrorState } from './ErrorState.tsx';
import { IconButton } from './IconButton.tsx';
import { Input } from './Input.tsx';
import { Meter, meterTone } from './Meter.tsx';
import { Select } from './Select.tsx';
import { Skeleton } from './Skeleton.tsx';
import { Tab, TabList, TabPanel, Tabs } from './Tabs.tsx';
import { Textarea } from './Textarea.tsx';
import { ToastProvider, useToast } from './Toast.tsx';

setupDom();

describe('Button', () => {
  it('is a type="button" by default and runs onClick', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('type')).toBe('button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('while loading: disabled, aria-busy, clicks ignored', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('variants use token classes only', () => {
    expect(buttonClasses('primary')).toContain('bg-accent');
    expect(buttonClasses('danger', 'sm')).toContain('bg-danger');
    expect(buttonClasses()).toContain('bg-surface');
    expect(buttonClasses('ghost')).toContain('bg-transparent');
    render(
      <Button type="submit" variant="primary" className="extra">
        Go
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Go' });
    expect(button.getAttribute('type')).toBe('submit');
    expect(button.className).toContain('extra');
  });

  it('cx skips falsy parts', () => {
    expect(cx('a', false, undefined, null, '', 'b')).toBe('a b');
  });
});

describe('IconButton', () => {
  it('has its label as the accessible name and tooltip; the icon is hidden', () => {
    render(<IconButton label="New canvas" icon="plus" />);
    const button = screen.getByRole('button', { name: 'New canvas' });
    expect(button.getAttribute('title')).toBe('New canvas');
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Input, Textarea, Select', () => {
  it('Input: label linked; hint and error described; aria-invalid with an error', () => {
    render(<Input label="Email" hint="We send a link" error="Enter a valid email address." />);
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(described).toHaveLength(2);
    const texts = described.map((id) => document.getElementById(id)?.textContent);
    expect(texts).toEqual(['We send a link', 'Enter a valid email address.']);
    expect(screen.getByRole('alert').textContent).toBe('Enter a valid email address.');
  });

  it('Input without hint or error has no description and is not invalid', () => {
    render(<Input label="Name" hideLabel />);
    const input = screen.getByLabelText('Name');
    expect(input.getAttribute('aria-describedby')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByText('Name').className).toContain('sr-only');
  });

  it('Input keeps an explicit id', () => {
    render(<Input label="Name" id="custom" />);
    expect(screen.getByLabelText('Name').id).toBe('custom');
  });

  it('Textarea is labelled and takes input', async () => {
    render(<Textarea label="Notes" />);
    const area = screen.getByLabelText('Notes');
    await userEvent.type(area, 'hello');
    expect((area as HTMLTextAreaElement).value).toBe('hello');
  });

  it('TC-A11Y-015 Select: a labelled button that shows the choice, and a list of the options in the app’s own look (OQ-150)', async () => {
    const onValueChange = vi.fn();
    const options = [
      { value: '', label: 'Not connected' },
      { value: 'blank', label: 'Blank', description: 'Nothing in it' },
      { value: 'new', label: 'Paste a new key…', action: true },
    ];
    const { rerender } = render(
      <Select
        label="Template"
        options={options}
        value=""
        onValueChange={onValueChange}
        error="Pick one"
      />,
    );
    // The label names the button, which says what is chosen: here the option whose value is ''.
    const select = screen.getByLabelText('Template');
    expect(select.getAttribute('role')).toBe('combobox');
    expect(select.textContent).toBe('Not connected');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.getAttribute('aria-expanded')).toBe('false');
    // Closed, there is no list in the page.
    expect(screen.queryAllByRole('option')).toEqual([]);

    await userEvent.click(select);
    const list = await screen.findByRole('listbox');
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Not connected', 'BlankNothing in it', 'Paste a new key…']);
    // The chosen one is marked; the thing to do is set apart by a line.
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.getAttribute('aria-selected')),
    ).toEqual(['true', 'false', 'false']);
    expect(list.querySelectorAll('[role="separator"], [aria-hidden="true"].h-px')).toHaveLength(1);
    await userEvent.click(within(list).getByRole('option', { name: /^Blank/ }));
    expect(onValueChange.mock.calls).toEqual([['blank']]);
    expect(screen.queryByRole('listbox')).toBeNull();

    // The empty value is a choice like any other, and comes back as ''.
    rerender(
      <Select label="Template" options={options} value="blank" onValueChange={onValueChange} />,
    );
    expect(screen.getByLabelText('Template').textContent).toBe('Blank');
    await choose(screen.getByLabelText('Template'), '');
    expect(onValueChange.mock.calls).toEqual([['blank'], ['']]);

    // A value that is none of the options shows the placeholder; disabled, it can't be opened.
    rerender(
      <Select
        label="Template"
        options={options}
        value="gone"
        placeholder="Choose one"
        disabled
        onValueChange={onValueChange}
      />,
    );
    expect(screen.getByLabelText('Template').textContent).toBe('Choose one');
    expect(screen.getByLabelText('Template')).toHaveProperty('disabled', true);
  });

  it('TC-A11Y-015 Select works from the keyboard: Enter opens it, arrows move, Enter chooses', async () => {
    const onValueChange = vi.fn();
    render(
      <Select
        label="Access"
        options={[
          { value: 'build', label: 'Read and build' },
          { value: 'read', label: 'Read only' },
        ]}
        value="build"
        onValueChange={onValueChange}
      />,
    );
    screen.getByLabelText('Access').focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('listbox')).toBeTruthy();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onValueChange.mock.calls).toEqual([['read']]);
  });

  it('TC-A11Y-015 an input in a grey box is white with an edge, by one set of classes and not two that fight (OQ-150)', () => {
    render(
      <>
        <Input label="Plain" />
        <Input label="In a box" onMuted />
      </>,
    );
    const plain = screen.getByLabelText('Plain').className.split(' ');
    const boxed = screen.getByLabelText('In a box').className.split(' ');
    expect(plain.filter((c) => c.startsWith('bg-'))).toEqual(['bg-surface-muted']);
    expect(boxed.filter((c) => c.startsWith('bg-'))).toEqual(['bg-surface']);
    expect(boxed.some((c) => c.startsWith('shadow-[inset'))).toBe(true);
  });
});

function DialogHarness({
  onOpenChange,
  autoFocus = false,
}: {
  onOpenChange: (open: boolean) => void;
  autoFocus?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        Open
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        title="Delete secret?"
        description="Panes using it stop working."
        footer={<Button>Confirm</Button>}
      >
        <Input label="Type the name" autoFocus={autoFocus} />
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('is a labelled, described modal that takes focus; Escape closes it and focus returns', async () => {
    const onOpenChange = vi.fn();
    render(<DialogHarness onOpenChange={onOpenChange} />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Delete secret?' });
    expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
    expect(screen.getByText('Panes using it stop working.')).toBeTruthy();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it('focus returns to the opener even when a field inside takes focus first (autoFocus, NFR-04)', async () => {
    render(<DialogHarness onOpenChange={vi.fn()} autoFocus />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByLabelText('Type the name'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it('Tab stays inside the dialog (focus trap)', async () => {
    render(<DialogHarness onOpenChange={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog');
    for (let i = 0; i < 6; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it('the close button closes it', async () => {
    const onOpenChange = vi.fn();
    render(<DialogHarness onOpenChange={onOpenChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('without a description it has no aria-describedby', () => {
    render(
      <Dialog open onOpenChange={vi.fn()} title="Plain">
        <p>Body</p>
      </Dialog>,
    );
    expect(
      screen.getByRole('dialog', { name: 'Plain' }).getAttribute('aria-describedby'),
    ).toBeNull();
  });
});

describe('Tabs', () => {
  it('shows one panel; clicking and arrow keys switch tabs', async () => {
    render(
      <Tabs defaultValue="html">
        <TabList label="Files">
          <Tab value="html">index.html</Tab>
          <Tab value="css">style.css</Tab>
        </TabList>
        <TabPanel value="html">HTML editor</TabPanel>
        <TabPanel value="css">CSS editor</TabPanel>
      </Tabs>,
    );
    expect(screen.getByRole('tablist', { name: 'Files' })).toBeTruthy();
    expect(screen.getByRole('tabpanel').textContent).toBe('HTML editor');
    await userEvent.click(screen.getByRole('tab', { name: 'style.css' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('CSS editor');
    expect(screen.getByRole('tab', { name: 'style.css' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement?.textContent).toBe('index.html');
    expect(screen.getByRole('tabpanel').textContent).toBe('HTML editor');
  });
});

function ToastButton() {
  const toast = useToast();
  return (
    <>
      <Button
        onClick={() => {
          toast({
            title: 'Layout changed in another tab.',
            description: 'Reload to see it.',
            tone: 'danger',
            action: { label: 'Reload', onClick: reload },
          });
        }}
      >
        Fail
      </Button>
      <Button
        onClick={() => {
          toast({ title: 'Saved' });
        }}
      >
        Save
      </Button>
    </>
  );
}
const reload = vi.fn();

describe('Toast', () => {
  it('shows title, description and action; dismiss removes it', async () => {
    render(
      <ToastProvider>
        <ToastButton />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Fail' }));
    expect(screen.getByText('Layout changed in another tab.')).toBeTruthy();
    expect(screen.getByText('Reload to see it.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledOnce();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Saved')).toBeTruthy();
    const dismiss = screen.getAllByRole('button', { name: 'Dismiss' });
    await userEvent.click(last(dismiss));
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('useToast outside the provider fails loudly', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<ToastButton />)).toThrow(/ToastProvider/);
  });
});

describe('Card, Badge, EmptyState, ErrorState, Skeleton', () => {
  it('Card renders a titled section with actions', () => {
    render(
      <Card title="Secrets" actions={<Button>Add secret</Button>}>
        body
      </Card>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Secrets' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add secret' })).toBeTruthy();
  });

  it('Card without a title has no heading', () => {
    render(<Card>body</Card>);
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('Badge tones', () => {
    render(
      <>
        <Badge>Draft</Badge>
        <Badge tone="danger">Error</Badge>
      </>,
    );
    expect(screen.getByText('Draft').className).toContain('bg-surface-muted');
    expect(screen.getByText('Error').className).toContain('text-danger');
  });

  it('EmptyState shows title, description and action', () => {
    render(
      <EmptyState
        title="This canvas is empty."
        description="Add a pane, or create one in the editor."
        action={<Button>Add pane</Button>}
      />,
    );
    expect(screen.getByRole('heading', { name: 'This canvas is empty.' })).toBeTruthy();
    expect(screen.getByText('Add a pane, or create one in the editor.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add pane' })).toBeTruthy();
  });

  it('EmptyState with a title only', () => {
    render(<EmptyState title="Nothing" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('ErrorState is an alert with a retry', async () => {
    const onRetry = vi.fn();
    render(<ErrorState message="Network down" onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain('Network down');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('ErrorState without retry', () => {
    render(<ErrorState title="Oops" message="m" />);
    expect(screen.getByRole('heading', { name: 'Oops' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('Skeleton is hidden from assistive tech', () => {
    const { container } = render(<Skeleton className="h-4" />);
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Meter', () => {
  it('is a labelled meter with value text', () => {
    render(
      <Meter
        label="Proxy calls"
        value={42_180}
        max={100_000}
        valueText="42,180 / 100,000 this month"
      />,
    );
    const meter = screen.getByRole('meter', { name: 'Proxy calls' });
    expect(meter.getAttribute('aria-valuenow')).toBe('42180');
    expect(meter.getAttribute('aria-valuemax')).toBe('100000');
    expect(meter.getAttribute('aria-valuetext')).toBe('42,180 / 100,000 this month');
    expect((meter.firstElementChild as HTMLElement).style.width).toBe('42.18%');
    expect(screen.getByText('42,180 / 100,000 this month')).toBeTruthy();
  });

  it('clamps out-of-range values and colours by how close to the limit', () => {
    render(<Meter label="Over" value={150} max={100} valueText="150 / 100" />);
    const meter = screen.getByRole('meter', { name: 'Over' });
    expect(meter.getAttribute('aria-valuenow')).toBe('100');
    expect((meter.firstElementChild as HTMLElement).className).toContain('bg-danger');
    expect(meterTone(10, 100)).toBe('normal');
    expect(meterTone(80, 100)).toBe('warning');
    expect(meterTone(100, 100)).toBe('danger');
    expect(meterTone(0, 0)).toBe('danger');
  });

  it('a zero limit renders full', () => {
    render(<Meter label="None" value={-5} max={0} valueText="0 / 0" />);
    const meter = screen.getByRole('meter', { name: 'None' });
    expect(meter.getAttribute('aria-valuenow')).toBe('0');
    expect((meter.firstElementChild as HTMLElement).style.width).toBe('100%');
  });
});
