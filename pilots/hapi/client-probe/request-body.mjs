// Text of a small request. Answers 413 itself and returns null when it is over the byte limit.
export async function readBody(req,res,limit){
  const parts=[];let length=0;
  for await(const part of req){length+=part.length;if(length>limit){res.writeHead(413).end();return null;}parts.push(part);}
  return Buffer.concat(parts).toString();
}
