import {MathfieldElement} from 'mathlive';

export function configureFormulaKeyboard(container){
 MathfieldElement.fontsDirectory='/vendor/fonts';
 MathfieldElement.soundsDirectory=null;
 const slot='\\placeholder{}';
 const key=(latex,variants)=>({latex,insert:latex,...(variants?{variants:variants.map(l=>({latex:l,insert:l})),aside:'•'}:{})});
 const compact=(latex,variants)=>({...key(latex,variants),class:'folio-compact-key'});
 const basic=[
 [{latex:'\\vec{#?}',insert:'\\vec{#?}',tooltip:'Вектор'},key('\\Delta')],
 [key(`\\frac{${slot}}{${slot}}`,[`\\frac{${slot}}{${slot}}`,`${slot}\\frac{${slot}}{${slot}}`]),key(`\\sqrt{${slot}}`,[`\\sqrt{${slot}}`,`\\sqrt[${slot}]{${slot}}`]),key(`${slot}^{2}`,[`${slot}^{2}`,`${slot}^{${slot}}`,`${slot}_{${slot}}`]),key(`\\left(${slot}\\right)`,[`\\left(${slot}\\right)`,`\\left[${slot}\\right]`,`\\left\\{${slot}\\right\\}`,`\\left|${slot}\\right|`]),key('>', ['>','<','\\ge','\\le','\\ne','\\approx']),key('\\pi',['\\pi','\\theta','\\alpha','\\beta','\\gamma','\\Delta','\\lambda','\\mu','\\omega'])],
 ['7','8','9',key('+',['+','\\pm','\\mp']),key('-'),key('=',['=','\\ne','\\equiv','\\approx'])],
 ['4','5','6',key('\\cdot',['\\cdot','\\times']),key('\\div'),key('\\infty')],
 ['1','2','3','0','.',key('\\%')],
 [{label:'←',command:'moveToPreviousChar'},{label:'→',command:'moveToNextChar'},{label:'⇥',tooltip:'Следующее поле',command:'moveToNextPlaceholder',width:2},{label:'⌫',command:'deleteBackward'},{label:'Все',tooltip:'Выделить всё',command:'selectAll'}]
 ];
 const functions=[
 ['\\sin','\\cos','\\tan','\\cot','\\sec','\\csc'].map(l=>key(l+`(${slot})`,[l+`(${slot})`,'\\operatorname{arc'+l.slice(1)+'}'+`(${slot})`,'\\operatorname{'+l.slice(1)+'h}'+`(${slot})`,'\\operatorname{ar'+l.slice(1)+'h}'+`(${slot})`])),
 [compact(`\\log_{10}(${slot})`,[`\\log_{10}(${slot})`,`\\log_{2}(${slot})`,`\\log_{${slot}}(${slot})`]),key(`\\ln(${slot})`),key(`e^{${slot}}`),key(`\\left|${slot}\\right|`),key(`${slot}!`),compact(`\\binom{${slot}}{${slot}}`)],
 [key(`A_{${slot}}^{${slot}}`,[`A_{${slot}}^{${slot}}`,`C_{${slot}}^{${slot}}`,`P_{${slot}}`]),key(`f(${slot})`,[`f(${slot})`,`${slot}(${slot})`,`f(${slot},${slot})`]),key('i'),key(`\\overline{${slot}}`),compact(`\\begin{pmatrix}${slot}&${slot}\\\\${slot}&${slot}\\end{pmatrix}`),compact(`\\begin{vmatrix}${slot}&${slot}\\\\${slot}&${slot}\\end{vmatrix}`)],
 [key(`${slot}^{\\circ}`,[`${slot}^{\\circ}`,`${slot}^{\\circ}${slot}'`,`${slot}^{\\circ}${slot}'${slot}''`]),key('\\operatorname{rad}'),key('\\in',['\\in','\\notin','\\subset','\\cup','\\cap']),key('\\mathbb{R}',['\\mathbb{R}','\\mathbb{N}','\\mathbb{Z}','\\mathbb{Q}','\\mathbb{C}']),{label:'←',command:'moveToPreviousChar'},{label:'⌫',command:'deleteBackward'}]
 ];
 const calculus=[
 [compact(`\\lim_{${slot}\\to${slot}}${slot}`,[`\\lim_{${slot}\\to${slot}}${slot}`,`\\lim_{${slot}\\to${slot}^{+}}${slot}`,`\\lim_{${slot}\\to${slot}^{-}}${slot}`]),key(`\\frac{d}{d${slot}}${slot}`),compact(`\\int ${slot}\\,d${slot}`),compact(`\\int_{${slot}}^{${slot}}${slot}\\,d${slot}`)],
 [key(`\\frac{d${slot}}{d${slot}}`),compact(`\\frac{d^{${slot}}${slot}}{d${slot}^{${slot}}}`),key(`${slot}'`),compact(`\\sum_{${slot}=${slot}}^{${slot}}${slot}`)],
 [key(`${slot}_{${slot}}`),compact(`\\prod_{${slot}=${slot}}^{${slot}}${slot}`),key(`\\frac{\\partial ${slot}}{\\partial ${slot}}`),key('\\infty')],
 [{label:'←',command:'moveToPreviousChar'},{label:'→',command:'moveToNextChar'},{label:'⇥',tooltip:'Следующее поле',command:'moveToNextPlaceholder'},{label:'⌫',command:'deleteBackward'}]
 ];
 window.mathVirtualKeyboard.layouts=[{label:'Основное',rows:basic,displayEditToolbar:false},{label:'Функции',rows:functions,displayEditToolbar:false},{label:'Анализ',rows:calculus,displayEditToolbar:false}];
 window.mathVirtualKeyboard.container=container;
}
