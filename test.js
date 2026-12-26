const assert=require('node:assert');
const {knitPattern,fallbackVerdict}=require('./server.js');
const repos=[{name:'a',language:'JavaScript',stargazers_count:50,forks_count:5,open_issues_count:9,html_url:'https://github.com/x/a'},
{name:'b',language:'Python',stargazers_count:3,forks_count:0,open_issues_count:1,html_url:'https://github.com/x/b'}];
const k=knitPattern({login:'demo'},repos);
assert.equal(k.stars,53); assert.equal(k.issues,10); assert.equal(k.rows.length,9);
assert.ok(k.ugliness>0&&k.ugliness<=100); assert.equal(k.priorities[0].repo,'a');
assert.ok(fallbackVerdict({login:'demo'},k).includes('demo'));
const k2=knitPattern({login:'demo'},repos); assert.deepEqual(k.rows,k2.rows,'deterministic sweater');
console.log('all tests pass', {ugliness:k.ugliness, stars:k.stars, mothHoles:k.mothHoles});
