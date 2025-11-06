const express = require('express')
const sqlite3 = require('sqlite3')
const {open} = require('sqlite')
const path = require('path')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')

const app = express()
app.use(express.json())

const dbPath = path.join(__dirname, 'twitterClone.db')
let db = null

const initializeDBAndServer = async () => {
  try {
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database,
    })
    app.listen(3000, () =>
      console.log('Server running at http://localhost:3000/'),
    )
  } catch (e) {
    console.log(`DB Error: ${e.message}`)
    process.exit(1)
  }
}
initializeDBAndServer()

app.post('/register/', async (req, res) => {
  const {username, password, name, gender} = req.body
  const userCheckQuery = `SELECT * FROM user WHERE username='${username}';`
  const dbUser = await db.get(userCheckQuery)

  if (dbUser) {
    res.status(400).send('User already exists')
  } else if (password.length < 6) {
    res.status(400).send('Password is too short')
  } else {
    const hashedPassword = await bcrypt.hash(password, 10)
    const createUserQuery = `
      INSERT INTO user (username, password, name, gender)
      VALUES ('${username}', '${hashedPassword}', '${name}', '${gender}');
    `
    await db.run(createUserQuery)
    res.status(200).send('User created successfully')
  }
})

app.post('/login/', async (req, res) => {
  const {username, password} = req.body
  const getUserQuery = `SELECT * FROM user WHERE username='${username}';`
  const user = await db.get(getUserQuery)

  if (!user) {
    res.status(400).send('Invalid user')
  } else {
    const isPasswordValid = await bcrypt.compare(password, user.password)
    if (!isPasswordValid) {
      res.status(400).send('Invalid password')
    } else {
      const payload = {username, userId: user.user_id}
      const jwtToken = jwt.sign(payload, 'SECRET_KEY')
      res.send({jwtToken})
    }
  }
})

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization']
  if (authHeader === undefined) {
    res.status(401).send('Invalid JWT Token')
  } else {
    const jwtToken = authHeader.split(' ')[1]
    jwt.verify(jwtToken, 'SECRET_KEY', (error, payload) => {
      if (error) {
        res.status(401).send('Invalid JWT Token')
      } else {
        req.username = payload.username
        req.userId = payload.userId
        next()
      }
    })
  }
}

app.get('/user/tweets/feed/', authenticateToken, async (req, res) => {
  const {userId} = req
  const query = `
    SELECT username, tweet, date_time AS dateTime
    FROM follower
    INNER JOIN tweet ON follower.following_user_id = tweet.user_id
    INNER JOIN user ON user.user_id = tweet.user_id
    WHERE follower.follower_user_id = ${userId}
    ORDER BY date_time DESC
    LIMIT 4;
  `
  const tweets = await db.all(query)
  res.send(tweets)
})

app.get('/user/following/', authenticateToken, async (req, res) => {
  const {userId} = req
  const query = `
    SELECT name
    FROM follower
    INNER JOIN user ON follower.following_user_id = user.user_id
    WHERE follower.follower_user_id = ${userId};
  `
  const result = await db.all(query)
  res.send(result)
})

app.get('/user/followers/', authenticateToken, async (req, res) => {
  const {userId} = req
  const query = `
    SELECT name
    FROM follower
    INNER JOIN user ON follower.follower_user_id = user.user_id
    WHERE follower.following_user_id = ${userId};
  `
  const result = await db.all(query)
  res.send(result)
})

const verifyAccess = async (userId, tweetId) => {
  const accessQuery = `
    SELECT * 
    FROM tweet INNER JOIN follower 
    ON tweet.user_id = follower.following_user_id
    WHERE tweet.tweet_id = ${tweetId} AND follower.follower_user_id = ${userId};
  `
  const valid = await db.get(accessQuery)
  return valid !== undefined
}

app.get('/tweets/:tweetId/', authenticateToken, async (req, res) => {
  const {userId} = req
  const {tweetId} = req.params
  const valid = await verifyAccess(userId, tweetId)

  if (!valid) {
    res.status(401).send('Invalid Request')
  } else {
    const query = `
      SELECT tweet,
             (SELECT COUNT(*) FROM like WHERE tweet_id=${tweetId}) AS likes,
             (SELECT COUNT(*) FROM reply WHERE tweet_id=${tweetId}) AS replies,
             date_time AS dateTime
      FROM tweet
      WHERE tweet_id=${tweetId};
    `
    const result = await db.get(query)
    res.send(result)
  }
})

app.get('/tweets/:tweetId/likes/', authenticateToken, async (req, res) => {
  const {userId} = req
  const {tweetId} = req.params
  const valid = await verifyAccess(userId, tweetId)

  if (!valid) {
    res.status(401).send('Invalid Request')
  } else {
    const query = `
      SELECT username
      FROM like INNER JOIN user ON like.user_id = user.user_id
      WHERE like.tweet_id=${tweetId};
    `
    const likes = await db.all(query)
    res.send({likes: likes.map(obj => obj.username)})
  }
})

app.get('/tweets/:tweetId/replies/', authenticateToken, async (req, res) => {
  const {userId} = req
  const {tweetId} = req.params
  const valid = await verifyAccess(userId, tweetId)

  if (!valid) {
    res.status(401).send('Invalid Request')
  } else {
    const query = `
      SELECT name, reply
      FROM reply INNER JOIN user ON reply.user_id = user.user_id
      WHERE tweet_id=${tweetId};
    `
    const replies = await db.all(query)
    res.send({replies})
  }
})

app.get('/user/tweets/', authenticateToken, async (req, res) => {
  const {userId} = req
  const query = `
    SELECT tweet,
           COUNT(DISTINCT like.like_id) AS likes,
           COUNT(DISTINCT reply.reply_id) AS replies,
           tweet.date_time AS dateTime
    FROM tweet
    LEFT JOIN like ON tweet.tweet_id = like.tweet_id
    LEFT JOIN reply ON tweet.tweet_id = reply.tweet_id
    WHERE tweet.user_id = ${userId}
    GROUP BY tweet.tweet_id;
  `
  const tweets = await db.all(query)
  res.send(tweets)
})

app.post('/user/tweets/', authenticateToken, async (req, res) => {
  const {tweet} = req.body
  const {userId} = req
  const dateTime = new Date().toISOString().replace('T', ' ').split('.')[0]
  const query = `
    INSERT INTO tweet (tweet, user_id, date_time)
    VALUES ('${tweet}', ${userId}, '${dateTime}');
  `
  await db.run(query)
  res.send('Created a Tweet')
})

app.delete('/tweets/:tweetId/', authenticateToken, async (req, res) => {
  const {tweetId} = req.params
  const {userId} = req

  const tweet = await db.get(
    `SELECT * FROM tweet WHERE tweet_id=${tweetId} AND user_id=${userId};`,
  )

  if (!tweet) {
    res.status(401).send('Invalid Request')
  } else {
    await db.run(`DELETE FROM tweet WHERE tweet_id=${tweetId};`)
    res.send('Tweet Removed')
  }
})

module.exports = app
