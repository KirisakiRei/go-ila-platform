import * as React from 'react'
import { cn } from '@/lib/utils'
import { Dropdown, type DropdownOption } from './dropdown'

function extractOptionText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractOptionText).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractOptionText(node.props.children)
  }
  return ''
}

function collectOptions(children: React.ReactNode, out: DropdownOption[]) {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    if (child.type === React.Fragment) {
      collectOptions((child.props as { children?: React.ReactNode }).children, out)
      return
    }
    if (child.type === 'option') {
      const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement>
      const label = extractOptionText(props.children).trim()
      const rawValue = props.value !== undefined ? String(props.value) : label
      out.push({
        value: rawValue,
        label: label || rawValue,
        disabled: Boolean(props.disabled),
      })
    }
  })
}

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & {
  align?: 'left' | 'right'
  minMenuWidth?: number
  menuClassName?: string
}

/**
 * Wrapper kompatibel `<select>` yang merender komponen `Dropdown` global.
 * Memparsing elemen `<option>` secara otomatis agar seluruh form dan filter
 * memakai tampilan dropdown yang konsisten dan responsif tema.
 */
const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      className,
      children,
      value,
      defaultValue,
      onChange,
      id,
      name,
      disabled,
      align,
      minMenuWidth,
      menuClassName,
      'aria-label': ariaLabel,
      'aria-invalid': ariaInvalid,
    },
    _ref,
  ) => {
    const options = React.useMemo(() => {
      const list: DropdownOption[] = []
      collectOptions(children, list)
      return list
    }, [children])

    const isControlled = value !== undefined
    const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(() =>
      defaultValue !== undefined ? String(defaultValue) : (options[0]?.value ?? ''),
    )

    const currentValue = isControlled ? String(value ?? '') : uncontrolledValue

    const handleChange = React.useCallback(
      (nextValue: string) => {
        if (!isControlled) {
          setUncontrolledValue(nextValue)
        }
        if (onChange) {
          const syntheticEvent = {
            target: { value: nextValue, name: name ?? '' },
            currentTarget: { value: nextValue, name: name ?? '' },
          } as unknown as React.ChangeEvent<HTMLSelectElement>
          onChange(syntheticEvent)
        }
      },
      [isControlled, name, onChange],
    )

    return (
      <Dropdown
        id={id}
        value={currentValue}
        onChange={handleChange}
        options={options}
        disabled={disabled}
        align={align}
        minMenuWidth={minMenuWidth}
        ariaLabel={ariaLabel}
        ariaInvalid={Boolean(ariaInvalid && ariaInvalid !== 'false')}
        menuClassName={menuClassName}
        className={cn('font-medium', className)}
      />
    )
  },
)
Select.displayName = 'Select'

export { Select }
