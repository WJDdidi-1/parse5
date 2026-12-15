import { it, expect, assert } from 'vitest';
import {
    parse,
    parseFragment,
    Parser,
    html,
    defaultTreeAdapter,
    ErrorCodes,
    type TreeAdapter,
    type DefaultTreeAdapterMap,
    type TreeAdapterTypeMap,
} from 'parse5';
import { generateTestsForEachTreeAdapter, treeAdapters } from 'parse5-test-utils/utils/common.js';

it.each(Object.entries(treeAdapters) as [string, TreeAdapter][])(
    'only reads integration-point attributes for MathML annotation-xml (%s)',
    (_name, adapter) => {
        let reads = 0;
        const treeAdapter: TreeAdapter = {
            ...adapter,
            getAttrList(element) {
                reads++;
                return adapter.getAttrList(element);
            },
        };
        parse('<svg a="1"><a></a><desc><b></b></desc></svg><math><mi><b></b></mi></math>', { treeAdapter });

        expect(reads).toBe(0);

        const element = adapter.createElement('annotation-xml', html.NS.MATHML, []);
        const encoded = adapter.createElement('annotation-xml', html.NS.MATHML, [
            { name: 'encoding', value: 'text/html' },
        ]);
        const parser = new Parser({ treeAdapter });

        expect(parser._isIntegrationPoint(html.TAG_ID.ANNOTATION_XML, element)).toBe(false);
        expect(parser._isIntegrationPoint(html.TAG_ID.ANNOTATION_XML, encoded)).toBe(true);
        expect(parser._isIntegrationPoint(html.TAG_ID.ANNOTATION_XML, encoded, html.NS.MATHML)).toBe(false);
        expect(reads).toBe(2);
    },
);

const encodedContext = defaultTreeAdapter.createElement('annotation-xml', html.NS.MATHML, [
    { name: 'encoding', value: 'text/html' },
]);

it.each([
    ['children of an HTML integration point', '<math><annotation-xml encoding=text/html>', '<i></i>', null],
    ['children of a plain annotation-xml', '<math><annotation-xml>', '<x></x>', null],
    ['p end tags', '<math><annotation-xml encoding=text/html>', '</p>', null],
    ['children of the fragment context', '', '<i></i>', encodedContext],
])('reads the attributes of an annotation-xml element once: %s', (_name, start, repeated, context) => {
    let reads = 0;
    const treeAdapter: TreeAdapter<DefaultTreeAdapterMap> = {
        ...defaultTreeAdapter,
        getAttrList(element) {
            reads++;
            return defaultTreeAdapter.getAttrList(element);
        },
    };
    const input = start + repeated.repeat(8);

    if (context) parseFragment(context, input, { treeAdapter });
    else parse(input, { treeAdapter });

    expect(reads).toBe(1);
});

it.each(Object.entries(treeAdapters) as [string, TreeAdapter][])(
    'keeps the decision with the element across stack edits (%s)',
    (_name, adapter) => {
        let reads = 0;
        const treeAdapter: TreeAdapter = {
            ...adapter,
            getAttrList(element) {
                reads++;
                return adapter.getAttrList(element);
            },
        };
        const parser = new Parser({ treeAdapter });
        const stack = parser.openElements;
        const root = adapter.createElement('html', html.NS.HTML, []);
        const encoded = adapter.createElement('annotation-xml', html.NS.MATHML, [
            { name: 'encoding', value: 'text/html' },
        ]);
        const plain = adapter.createElement(
            'annotation-xml',
            html.NS.MATHML,
            Array.from({ length: 64 }, (_, i) => ({ name: `a${i}`, value: 'v' })),
        );
        stack.push(root, html.TAG_ID.HTML);
        stack.push(encoded, html.TAG_ID.ANNOTATION_XML);

        expect(parser.tokenizer.inForeignNode).toBe(false);

        stack.push(plain, html.TAG_ID.ANNOTATION_XML);

        expect(parser.tokenizer.inForeignNode).toBe(true);

        stack.pop();

        expect(parser.tokenizer.inForeignNode).toBe(false);

        stack.replace(encoded, plain);

        expect(parser._isIntegrationPoint(html.TAG_ID.ANNOTATION_XML, stack.current)).toBe(false);

        stack.push(encoded, html.TAG_ID.ANNOTATION_XML);
        stack.shortenToLength(2);

        expect(parser.tokenizer.inForeignNode).toBe(true);

        stack.push(encoded, html.TAG_ID.ANNOTATION_XML);
        stack.popAllUpToHtmlElement();
        stack.push(plain, html.TAG_ID.ANNOTATION_XML);

        expect(parser.tokenizer.inForeignNode).toBe(true);
        // Each element is read on its first check and again on the first check after it was popped.
        expect(reads).toBe(5);
    },
);

it('decides a fragment context afresh for each parser', () => {
    const context = defaultTreeAdapter.createElement('annotation-xml', html.NS.MATHML, []);

    expect(Parser.getFragmentParser(context).tokenizer.inForeignNode).toBe(true);

    defaultTreeAdapter.adoptAttributes(context, [{ name: 'encoding', value: 'text/html' }]);

    expect(Parser.getFragmentParser(context).tokenizer.inForeignNode).toBe(false);
});

/** A tree on one line: elements with the prefix of a foreign namespace, text and comment data in quotes. */
function dumpTree<T extends TreeAdapterTypeMap>(node: T['node'], treeAdapter: TreeAdapter<T>): string {
    if (treeAdapter.isTextNode(node)) return JSON.stringify(treeAdapter.getTextNodeContent(node));
    if (treeAdapter.isCommentNode(node)) return `<!--${JSON.stringify(treeAdapter.getCommentNodeContent(node))}-->`;

    const ns = treeAdapter.getNamespaceURI(node);
    const qualifiedName = `${ns === html.NS.SVG ? 'svg:' : ns === html.NS.MATHML ? 'math:' : ''}${treeAdapter.getTagName(node)}`;
    const attrs = treeAdapter
        .getAttrList(node)
        .map(({ name, value }) => ` ${name}=${JSON.stringify(value)}`)
        .join('');
    const children = treeAdapter
        .getChildNodes(node)
        .map((child) => dumpTree(child, treeAdapter))
        .join('');

    return children ? `<${qualifiedName}${attrs}>${children}</${qualifiedName}>` : `<${qualifiedName}${attrs}/>`;
}

function dumpChildren<T extends TreeAdapterTypeMap>(nodes: T['node'][], treeAdapter: TreeAdapter<T>): string {
    return nodes.map((child) => dumpTree(child, treeAdapter)).join('');
}

function dumpFragment<T extends TreeAdapterTypeMap>(
    context: T['element'] | null,
    input: string,
    treeAdapter: TreeAdapter<T>,
): string {
    return dumpChildren(treeAdapter.getChildNodes(parseFragment(context, input, { treeAdapter })), treeAdapter);
}

// The namespace of the adjusted current node decides whether `<![CDATA[` starts a CDATA section. An integration
// point is in a foreign namespace as well, so it is text there; in HTML content it is a bogus comment.
const CDATA_CASES: [string, string, string][] = [
    ['SVG desc', '<svg><desc><![CDATA[a]]></desc></svg>', '<svg:svg><svg:desc>"a"</svg:desc></svg:svg>'],
    ['SVG title', '<svg><title><![CDATA[a]]></title></svg>', '<svg:svg><svg:title>"a"</svg:title></svg:svg>'],
    [
        'SVG foreignObject',
        '<svg><foreignObject><![CDATA[a]]></foreignObject></svg>',
        '<svg:svg><svg:foreignObject>"a"</svg:foreignObject></svg:svg>',
    ],
    [
        'annotation-xml encoding="text/html"',
        '<math><annotation-xml encoding="text/html"><![CDATA[a]]></annotation-xml></math>',
        '<math:math><math:annotation-xml encoding="text/html">"a"</math:annotation-xml></math:math>',
    ],
    [
        'annotation-xml encoding="application/xhtml+xml"',
        '<math><annotation-xml encoding="application/xhtml+xml"><![CDATA[a]]></annotation-xml></math>',
        '<math:math><math:annotation-xml encoding="application/xhtml+xml">"a"</math:annotation-xml></math:math>',
    ],
    ['MathML mi', '<math><mi><![CDATA[a]]></mi></math>', '<math:math><math:mi>"a"</math:mi></math:math>'],
    [
        'MathML mtext',
        '<math><mtext><![CDATA[a]]></mtext></math>',
        '<math:math><math:mtext>"a"</math:mtext></math:math>',
    ],
    ['text after text', '<svg><desc>x<![CDATA[e]]></desc></svg>', '<svg:svg><svg:desc>"xe"</svg:desc></svg:svg>'],
    ['no content', '<svg><desc><![CDATA[]]></desc></svg>', '<svg:svg><svg:desc/></svg:svg>'],
    [
        'markup as text',
        '<svg><desc><![CDATA[<!---->]]></desc></svg>',
        '<svg:svg><svg:desc>"<!---->"</svg:desc></svg:svg>',
    ],
    ['no end', '<svg><desc><![CDATA[a</desc></svg>', '<svg:svg><svg:desc>"a</desc></svg>"</svg:desc></svg:svg>'],
    [
        'markup after it',
        '<svg><desc><![CDATA[a]]><b>c</b></desc></svg>',
        '<svg:svg><svg:desc>"a"<b>"c"</b></svg:desc></svg:svg>',
    ],
    ['after a self-closing integration point', '<svg><desc/><![CDATA[a]]></svg>', '<svg:svg><svg:desc/>"a"</svg:svg>'],
    [
        'mglyph in a text integration point',
        '<math><mtext><mglyph><![CDATA[a]]></mglyph></mtext></math>',
        '<math:math><math:mtext><math:mglyph>"a"</math:mglyph></math:mtext></math:math>',
    ],
    [
        'plain annotation-xml',
        '<math><annotation-xml><![CDATA[a]]></annotation-xml></math>',
        '<math:math><math:annotation-xml>"a"</math:annotation-xml></math:math>',
    ],
    ['directly in svg', '<svg><![CDATA[a]]></svg>', '<svg:svg>"a"</svg:svg>'],
    ['directly in math', '<math><![CDATA[a]]></math>', '<math:math>"a"</math:math>'],
    ['in HTML content', '<div><![CDATA[a]]></div>', '<div><!--"[CDATA[a]]"--></div>'],
    [
        'in an HTML element inside foreignObject',
        '<svg><foreignObject><div><![CDATA[a]]></div></foreignObject></svg>',
        '<svg:svg><svg:foreignObject><div><!--"[CDATA[a]]"--></div></svg:foreignObject></svg:svg>',
    ],
    [
        'in an HTML element named like an integration point',
        '<svg><desc><![CDATA[a]]><desc><![CDATA[b]]></desc></desc></svg>',
        '<svg:svg><svg:desc>"a"<desc><!--"[CDATA[b]]"--></desc></svg:desc></svg:svg>',
    ],
];

const ERROR_CASES: [string, string, string[]][] = [
    ['in an HTML integration point', '<svg><desc><![CDATA[a]]></desc></svg>', []],
    ['in a MathML text integration point', '<math><mtext><![CDATA[a]]></mtext></math>', []],
    ['without an end in an integration point', '<svg><desc><![CDATA[a</desc></svg>', [ErrorCodes.eofInCdata]],
    ['in HTML content', '<div><![CDATA[a]]></div>', [ErrorCodes.cdataInHtmlContent]],
    [
        'in an HTML element inside an integration point',
        '<svg><desc><![CDATA[a]]><desc><![CDATA[b]]></desc></desc></svg>',
        [ErrorCodes.cdataInHtmlContent],
    ],
];

// In the fragment case the adjusted current node is the context element.
const CONTEXT_CASES: [string, string, html.NS, { name: string; value: string }[], string][] = [
    ['SVG desc', 'desc', html.NS.SVG, [], '"a"'],
    ['MathML mtext', 'mtext', html.NS.MATHML, [], '"a"'],
    [
        'annotation-xml encoding="text/html"',
        'annotation-xml',
        html.NS.MATHML,
        [{ name: 'encoding', value: 'text/html' }],
        '"a"',
    ],
    ['SVG g', 'g', html.NS.SVG, [], '"a"'],
    ['HTML div', 'div', html.NS.HTML, [], '<!--"[CDATA[a]]"-->'],
];

generateTestsForEachTreeAdapter('CDATA section', (treeAdapter) => {
    it('tokenizes a CDATA section as text in an integration point and as a comment in HTML content', () => {
        for (const [name, input, expected] of CDATA_CASES) {
            assert.equal(dumpFragment(null, input, treeAdapter), expected, name);
        }
    });

    it('reports a CDATA section as a parse error in HTML content only', () => {
        for (const [name, input, expected] of ERROR_CASES) {
            const codes: string[] = [];

            parseFragment(input, { treeAdapter, onParseError: (err) => codes.push(err.code) });

            assert.deepEqual(codes, expected, name);
        }
    });

    // In the fragment case the adjusted current node is the context element.
    it('tokenizes a CDATA section by the namespace of the fragment context', () => {
        for (const [name, tagName, namespaceURI, attrs, expected] of CONTEXT_CASES) {
            const context = treeAdapter.createElement(tagName, namespaceURI, attrs);

            assert.equal(dumpFragment(context, '<![CDATA[a]]>', treeAdapter), expected, name);
        }
    });
});
