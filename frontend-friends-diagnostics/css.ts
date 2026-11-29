import * as csstree from 'css-tree'

export type CssProblem = {
	/** Offset in the validated source where the problem starts */
	start: number
	/** Offset in the validated source where the problem ends */
	end: number
	message: string
	/** Identifier of the kind of problem, e.g. 'unknown-property' */
	code: string
}

type OffsetRange = { start: number, end: number }

/** Values using these functions are resolved at computed-value time, and can not be matched against the grammar. */
const substitutionFunction = /\b(var|env|attr|if|sibling-index|sibling-count)\(/i

const vendorPrefix = /^-(webkit|moz|ms|o)-/i

/**
 * Validates property names and values of a stylesheet.
 *
 * Note: css-tree only parses nested rules which start with `&`, e.g. `& > span { }`.
 * Other nested rules, and what follows them in the same block, are not validated.
 * Parse errors are therefore not reported, since they would be false positives for such rules.
 *
 * @param source The CSS source
 * @param ignoredRanges Ranges (e.g. interpolations) where problems should not be reported
 */
export function validateCss(source: string, ignoredRanges: OffsetRange[] = []): CssProblem[] {
	const problems: CssProblem[] = []

	const ast = csstree.parse(source, { positions: true })

	csstree.walk(ast, {
		visit: 'Declaration',
		enter(node) {
			const loc = node.loc
			if (!loc) return

			// The value of an interpolation is not known
			if (ignoredRanges.some(range => range.start <= loc.end.offset && loc.start.offset <= range.end)) return

			// Declarations in e.g. @font-face and @property are descriptors, not properties
			if (this.atrule && csstree.lexer.getAtrule(this.atrule.name)?.descriptors) return

			const problem = validateDeclaration(node, loc)
			if (problem) problems.push(problem)
		}
	})

	return problems
}

function validateDeclaration(node: csstree.Declaration, loc: csstree.CssLocation): CssProblem | undefined {
	const { property } = node

	// Custom properties can have any value
	if (property.startsWith('--')) return

	const nameRange = { start: loc.start.offset, end: loc.start.offset + property.length }

	if (!csstree.lexer.getProperty(property)) {
		if (!vendorPrefix.test(property)) {
			return { ...nameRange, message: `Unknown property '${property}'`, code: 'unknown-property' }
		}
		return
	}

	// Values which could not be parsed can not be matched
	if (node.value.type == 'Raw') return

	const valueText = csstree.generate(node.value)
	if (!valueText.trim()) {
		return { ...nameRange, message: `Missing value for '${property}'`, code: 'missing-value' }
	}
	if (substitutionFunction.test(valueText)) return

	const { error } = csstree.lexer.matchDeclaration(node)
	if (!error) return

	// Point at the mismatching part of the value when possible
	const errorLoc = (error as { loc?: csstree.CssLocation }).loc
	const range = errorLoc && errorLoc.end.offset > errorLoc.start.offset ? errorLoc : node.value.loc
	if (!range) return

	return {
		start: range.start.offset,
		end: Math.max(range.end.offset, range.start.offset + 1),
		message: `Invalid value for '${property}': '${valueText}'`,
		code: 'invalid-value'
	}
}
